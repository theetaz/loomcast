import type {
  JsonObject,
  MediaPublishRequest,
  PostOptions,
  TextPublishRequest,
  VideoPublishRequest,
} from "@loomcast/contracts";
import { z } from "zod";
import {
  createMetaGraphClient,
  type GraphClient,
  MetaGraphError,
  parseGraph,
} from "../../../../lib/meta-graph";
import { limitCaption } from "../../caption";
import { PublishFailure, publishError } from "../../errors";
import { videoFacts, videoOf } from "../../media";
import {
  buildFacebookPublish,
  FACEBOOK_THUMBNAIL_LIMITS,
  FACEBOOK_VIDEO_UPLOAD_TIMEOUT_MS,
  facebookMessage,
  facebookPublishRequest,
  facebookRequests,
  facebookStoredVideoFormat,
  facebookThumbnailIssue,
  validateFacebookRequest,
} from "../../requests/facebook";
import { isVideoRequest, type PlatformRequest } from "../../requests/types";
import type {
  AdapterIssue,
  PublishContext,
  PublisherAdapter,
  PublishMedia,
  PublishResult,
  StatusResult,
} from "../../types";
import {
  clientOptions,
  credentialsOf,
  type MetaAdapterOptions,
  metaCall,
  toGraphRequest,
} from "./meta-call";
import { PosterReadError, readPoster } from "./poster";
import {
  type FacebookFeedPost,
  FacebookFeedSchema,
  type FacebookPageVideo,
  type FacebookStories,
  FacebookStoriesSchema,
  type FacebookStory,
  FacebookVideosSchema,
  findSentPhotoStory,
  findSentPost,
  findSentVideo,
  recognisableVideo,
  type SentVideo,
  storyByPostId,
} from "./recover";
import { createRuploadClient, RUPLOAD_BASE_URL } from "./rupload";
import {
  FACEBOOK_UNCONFIRMED_VIDEO,
  FACEBOOK_UNCONFIRMED_VIDEO_WAIT_MS,
  type FacebookVideo,
  type FacebookVideoKind,
  FacebookVideoSchema,
  facebookPostPermalink,
  facebookStatusOf,
  finishTookEffect,
} from "./status";

// The live Facebook Page adapter. `publish` sends what `buildFacebookPublish` builds, by format:
// - Reel: `POST /{page-id}/video_reels {upload_phase: "start"}` → `{video_id, upload_url}`;
//   `POST rupload.facebook.com/video-upload/<version>/{video-id}` with `Authorization: OAuth` and
//   `file_url` (the public copy of the render), so the upload host fetches the video;
//   `POST /{page-id}/video_reels {upload_phase: "finish", video_id, video_state: "PUBLISHED",
//   description}`. Pending until processed. With a poster, the Reel's cover is then set:
//   `POST /{video-id}/thumbnails` (multipart: the poster's bytes as `source`, `is_preferred`),
//   best-effort, since the Reel is already live (`setCover`).
// - Video: `POST /{page-id}/videos {file_url, description, title}` → `{id}`. Pending. The call
//   answers once the platform has fetched the file, so it gets a longer timeout. A Reel the Page
//   Reels limits refuse (such as one longer than 90 s) goes out this way instead.
// - Photo: `POST /{page-id}/photos {url, caption, alt_text_custom}` → `{id, post_id}`, then
//   `GET /{post-id}?fields=permalink_url`. Published at once.
// - Multi-photo post: each photo `POST /{page-id}/photos {url, published: false}`, then
//   `POST /{page-id}/feed {message, attached_media[n]}` → `{id}` and the permalink. Published at
//   once.
// - Text post: `POST /{page-id}/feed {message, link}` → `{id}` and the permalink.
// - Photo story: the photo unpublished, then `POST /{page-id}/photo_stories {photo_id}` →
//   `{success, post_id}`, and the story's `url` from `GET /{page-id}/stories`. Published at once.
// - Video story: start, upload and finish on `/{page-id}/video_stories`, like a Reel. Pending.
// `status` reads `GET /{video-id}?fields=status,permalink_url` until a video's publishing phase
// completes. The post keeps one container id (the video or photo uploaded) and one external id
// (the video of a Reel or Page video, otherwise the Page post or story post).
//
// Double posts: the Graph client never retries a POST, and a publishing call that fails in
// transit is checked before the scheduler retries it. A lost Reel or video story finish is
// checked through the video's status; a lost feed post, photo post or photo story through the
// Page's latest posts or stories (`recover.ts`). A lost Page video upload is looked for among the
// Page's videos: found, it is polled like any other; not found yet, the post stays pending
// (`FACEBOOK_UNCONFIRMED_VIDEO`) while `status` keeps looking, since the platform may still be
// fetching the file, and fails without a retry if it never appears. When the call cannot be
// checked (the Page's videos cannot be read, a photo or text post without a caption), the failure
// is not retried, so the owner looks at the Page first. A retried multi-photo post uploads its
// photos again: photos uploaded unpublished by the failed attempt stay unpublished, never shown
// on the Page.

const GraphId = z.union([z.string().min(1), z.number()]).transform(String);

const StartSchema = z.object({
  video_id: GraphId,
  upload_url: z.string().optional(),
});

const SuccessSchema = z.object({ success: z.boolean().optional() });
const IdSchema = z.object({ id: GraphId });
const PhotoSchema = z.object({ id: GraphId, post_id: GraphId.optional() });
const StoryPostSchema = z.object({ success: z.boolean().optional(), post_id: GraphId.optional() });
const PermalinkFieldSchema = z.object({ permalink_url: z.string().optional() });

/** Which kind of video a post's `status` reads; null for posts published at once. */
function videoKindOf(media: PublishMedia): FacebookVideoKind | null {
  switch (media.format) {
    case "reel":
      // The same choice `publish` made: a Reel the Reels limits refuse went out as a Page video.
      return media.video === null
        ? "reel"
        : (facebookStoredVideoFormat("reel", media.video)?.format ?? "reel");
    case "video":
      return "video";
    case "story":
      return media.items[0]?.type === "video" ? "story" : null;
    default:
      return null;
  }
}

/** What a Page video upload sends that recognises the video among the Page's videos. */
function sentVideoOf(caption: string, options: PostOptions | undefined): SentVideo {
  return { description: limitCaption("facebook", caption), title: options?.facebook?.title };
}

/** The live Facebook Page adapter with `options`. */
export function createFacebookAdapter(options: MetaAdapterOptions): PublisherAdapter {
  const meta = options.platforms.meta;
  const graph: GraphClient = createMetaGraphClient(options.platforms, clientOptions(options));
  const rupload = createRuploadClient({
    baseUrl: `${(options.ruploadBaseUrl ?? RUPLOAD_BASE_URL).replace(/\/+$/, "")}/${options.platforms.metaGraphVersion}`,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });

  function requireApp(): void {
    if (meta === null) {
      throw PublishFailure.of(
        "not_configured",
        "The Meta app is not configured, so Facebook posts cannot be signed.",
        { retryable: false },
      );
    }
  }

  /** Sends one Graph API step and reads its answer with `schema`. */
  async function call<S extends z.ZodType>(
    context: PublishContext,
    step: PlatformRequest,
    accessToken: string,
    schema: S,
    what: string,
    timeoutMs?: number,
  ): Promise<z.output<S>> {
    return metaCall(context, options, step.step, async () =>
      parseGraph(
        schema,
        await graph.request({
          ...toGraphRequest(step, accessToken, context.signal),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        }),
        what,
      ),
    );
  }

  async function readVideo(
    context: PublishContext,
    step: PlatformRequest,
    accessToken: string,
  ): Promise<FacebookVideo> {
    return call(context, step, accessToken, FacebookVideoSchema, "the video status");
  }

  /** Whether `error` is a failure in transit of a call that may still have taken effect. */
  function lostInTransit(context: PublishContext, error: unknown): error is PublishFailure {
    return (
      error instanceof PublishFailure && error.error.code === "transient" && !context.signal.aborted
    );
  }

  /** `error` of a lost call that cannot be checked, made final so a retry cannot post twice. */
  function unconfirmed(error: PublishFailure, what: string): PublishFailure {
    return new PublishFailure({
      ...error.error,
      retryable: false,
      message: `${what} failed in transit and may have published the post; check the Page before publishing it again.`,
    });
  }

  /** After a `finish` that failed in transit: did it take effect anyway? */
  async function finishedAnyway(
    context: PublishContext,
    videoId: string,
    accessToken: string,
  ): Promise<boolean> {
    try {
      const video = await readVideo(
        context,
        facebookRequests.videoStatus(videoId, { accessToken }),
        accessToken,
      );
      return finishTookEffect(video);
    } catch (error) {
      if (context.signal.aborted) {
        throw error;
      }
      return false;
    }
  }

  /**
   * A best-effort read: the lookup after a lost call, or the permalink of a post already live.
   * Its failures are logged and give null. They are not reported as refused credentials: the post
   * did not fail on them, and reading the Page's feed may need a permission publishing does not.
   */
  async function lookup<S extends z.ZodType>(
    context: PublishContext,
    step: PlatformRequest,
    accessToken: string,
    schema: S,
    what: string,
  ): Promise<z.output<S> | null> {
    try {
      return parseGraph(
        schema,
        await graph.request(toGraphRequest(step, accessToken, context.signal)),
        what,
      );
    } catch (error) {
      context.logger.warn(
        { ...(error instanceof MetaGraphError ? error.toLog() : {}), step: step.step },
        `could not read ${what}`,
      );
      return null;
    }
  }

  /** After a feed or photo post that failed in transit: the post it created, if any. */
  async function postedAnyway(
    context: PublishContext,
    pageId: string,
    sent: { message: string; photoIds?: readonly string[] },
    accessToken: string,
  ): Promise<FacebookFeedPost | null> {
    const feed = await lookup(
      context,
      facebookRequests.recentPosts(pageId, { accessToken }),
      accessToken,
      FacebookFeedSchema,
      "the Page's posts",
    );
    return feed === null ? null : findSentPost(feed, sent, context.post.attemptStartedAt);
  }

  /**
   * After a Page video upload that failed in transit: the video it created, if the Page lists it;
   * undefined when the Page's videos cannot be read.
   */
  async function uploadedAnyway(
    context: PublishContext,
    pageId: string,
    sent: SentVideo,
    accessToken: string,
  ): Promise<FacebookPageVideo | null | undefined> {
    const videos = await lookup(
      context,
      facebookRequests.recentVideos(pageId, { accessToken }),
      accessToken,
      FacebookVideosSchema,
      "the Page's videos",
    );
    return videos === null ? undefined : findSentVideo(videos, sent, context.post.attemptStartedAt);
  }

  /** The Page's latest stories; null when they cannot be read. */
  async function readStories(
    context: PublishContext,
    pageId: string,
    accessToken: string,
  ): Promise<FacebookStories | null> {
    return lookup(
      context,
      facebookRequests.stories(pageId, { accessToken }),
      accessToken,
      FacebookStoriesSchema,
      "the Page's stories",
    );
  }

  /**
   * The permalink of a published post. Read after the post is live, so a failure (even an
   * abort) never loses the post: the link falls back to `/<post-id>`.
   */
  async function postPermalink(
    context: PublishContext,
    postId: string,
    accessToken: string,
  ): Promise<string> {
    const read = await lookup(
      context,
      facebookRequests.permalink(postId, { accessToken }),
      accessToken,
      PermalinkFieldSchema,
      "the post's permalink",
    );
    return facebookPostPermalink(postId, read?.permalink_url);
  }

  /** The permalink of a published story: its `url` among the Page's stories, else `/<post-id>`. */
  async function storyPermalink(
    context: PublishContext,
    pageId: string,
    postId: string,
    accessToken: string,
  ): Promise<string> {
    const stories = await readStories(context, pageId, accessToken);
    const story: FacebookStory | null = stories === null ? null : storyByPostId(stories, postId);
    return facebookPostPermalink(postId, story?.url);
  }

  /**
   * Sets the poster at `posterUrl` as the cover of the published Reel `videoId`: reads the
   * poster's public copy and uploads it to `POST /{video-id}/thumbnails` with `is_preferred`.
   * Best-effort: the Reel is already live, so every failure (an unreadable or unsuitable poster, a
   * refusal, a timeout, even an abort) is logged and returned as the outcome, never thrown; a
   * retry of the publish would upload the Reel again. A refused permission does not flag the
   * channel for reconnecting either: covers need permissions publishing does not
   * (`pages_manage_engagement`, `pages_read_user_content`), and the Reel went out without them.
   */
  async function setCover(
    context: PublishContext,
    videoId: string,
    posterUrl: string,
    accessToken: string,
  ): Promise<JsonObject> {
    const step = facebookRequests.thumbnail(videoId, posterUrl, { accessToken });
    const stopped = {
      cover: "failed",
      cover_error: "The publish stopped before the cover was set.",
    };
    if (context.signal.aborted) {
      return stopped;
    }
    try {
      const poster = await readPoster(posterUrl, {
        maxBytes: FACEBOOK_THUMBNAIL_LIMITS.maxBytes,
        signal: context.signal,
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      });
      const issue = facebookThumbnailIssue({ bytes: poster.size, mime: poster.mime });
      if (issue !== null || poster.file === null) {
        context.logger.warn(
          { videoId, step: step.step, bytes: poster.size, mime: poster.mime },
          "the Reel was published without its cover: the poster does not fit",
        );
        return { cover: "skipped", cover_error: issue ?? "The poster is too large for a cover." };
      }
      const answer = parseGraph(
        SuccessSchema,
        await graph.request(
          toGraphRequest(step, accessToken, context.signal, { source: poster.file }),
        ),
        "the Reel cover",
      );
      if (answer.success !== true) {
        context.logger.warn({ videoId, step: step.step }, "the platform did not confirm the cover");
        return { cover: "failed", cover_error: "The platform did not confirm the cover." };
      }
      return { cover: "set" };
    } catch (error) {
      if (context.signal.aborted) {
        return stopped;
      }
      context.logger.warn(
        { ...(error instanceof MetaGraphError ? error.toLog() : {}), videoId, step: step.step },
        "could not set the Reel cover",
      );
      return {
        cover: "failed",
        cover_error:
          error instanceof MetaGraphError
            ? error.error.message
            : error instanceof PosterReadError
              ? error.message
              : "The cover could not be set.",
      };
    }
  }

  async function publishReel(
    context: PublishContext,
    request: VideoPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const start = facebookRequests.startUpload(request.externalId, { accessToken });
    const started = await call(context, start, accessToken, StartSchema, "the upload start");
    const videoId = started.video_id;
    context.record({ response: { video_id: videoId } });

    const upload = facebookRequests.uploadFromUrl(videoId, request.videoUrl, { accessToken });
    await metaCall(context, options, upload.step, () => rupload.send(upload, context.signal));
    context.record({ response: { video_id: videoId, upload: "complete" } });

    const finish = facebookRequests.finishUpload(request, videoId, { accessToken });
    try {
      const finished = await call(context, finish, accessToken, SuccessSchema, "the upload finish");
      if (finished.success !== true) {
        throw PublishFailure.of("transient", "The platform did not confirm the Reel.");
      }
    } catch (error) {
      // A finish lost in transit may still have published the Reel: check before a retry
      // uploads it a second time.
      if (lostInTransit(context, error) && (await finishedAnyway(context, videoId, accessToken))) {
        context.logger.warn({ videoId }, "the Reel finish failed in transit but took effect");
      } else {
        throw error;
      }
    }
    const finished = { video_id: videoId, upload: "complete", finish: "accepted" };
    context.record({ response: finished });
    if (request.posterUrl !== undefined) {
      const cover = await setCover(context, videoId, request.posterUrl, accessToken);
      context.record({ response: { ...finished, ...cover } });
    }
    return { pending: true, containerId: videoId, externalId: videoId };
  }

  async function publishVideo(
    context: PublishContext,
    request: VideoPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const upload = facebookRequests.uploadVideo(request, { accessToken });
    let videoId: string;
    try {
      videoId = (
        await call(
          context,
          upload,
          accessToken,
          IdSchema,
          "the video upload",
          FACEBOOK_VIDEO_UPLOAD_TIMEOUT_MS,
        )
      ).id;
    } catch (error) {
      if (!lostInTransit(context, error)) {
        throw error;
      }
      // The platform may have taken the video anyway (it often finishes fetching a large file
      // after the call gave up): never upload it again. Look for it among the Page's videos.
      const sent = sentVideoOf(request.caption, request.options);
      if (!recognisableVideo(sent)) {
        throw unconfirmed(error, "The video upload");
      }
      const found = await uploadedAnyway(context, request.externalId, sent, accessToken);
      if (found === undefined) {
        throw unconfirmed(error, "The video upload");
      }
      if (found === null) {
        // Not listed yet: `status` keeps looking until it appears or the wait runs out.
        context.logger.warn("the video upload failed in transit; waiting for it on the Page");
        context.record({ response: { upload: "unconfirmed" } });
        return { pending: true, containerId: FACEBOOK_UNCONFIRMED_VIDEO };
      }
      context.logger.warn(
        { videoId: found.id },
        "the video upload failed in transit but took effect",
      );
      context.record({ response: { video_id: found.id, upload: "accepted", recovered: true } });
      return { pending: true, containerId: found.id, externalId: found.id };
    }
    context.record({ response: { video_id: videoId, upload: "accepted" } });
    return { pending: true, containerId: videoId, externalId: videoId };
  }

  async function publishPhoto(
    context: PublishContext,
    request: MediaPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const [item] = request.media;
    if (item === undefined) {
      throw PublishFailure.of("invalid_media", "A photo post carries one photo.", {
        retryable: false,
      });
    }
    const message = facebookMessage(request);
    const upload = facebookRequests.uploadPhoto(
      request.externalId,
      item,
      { caption: message, published: true },
      { accessToken },
    );
    let photo: z.output<typeof PhotoSchema>;
    try {
      photo = await call(context, upload, accessToken, PhotoSchema, "the photo upload");
    } catch (error) {
      if (!lostInTransit(context, error)) {
        throw error;
      }
      if (message === "") {
        throw unconfirmed(error, "The photo upload");
      }
      const found = await postedAnyway(context, request.externalId, { message }, accessToken);
      if (found === null) {
        throw error;
      }
      context.logger.warn({ postId: found.id }, "the photo post failed in transit but took effect");
      context.record({ response: { post_id: found.id, recovered: true } });
      return {
        pending: false,
        externalId: found.id,
        permalink: facebookPostPermalink(found.id, found.permalink_url),
      };
    }
    const postId = photo.post_id ?? photo.id;
    context.record({ response: { photo_id: photo.id, post_id: postId } });
    return {
      pending: false,
      containerId: photo.id,
      externalId: postId,
      permalink: await postPermalink(context, postId, accessToken),
    };
  }

  /** Publishes a feed post (text, link or multi-photo) and reads its permalink. */
  async function publishFeedPost(
    context: PublishContext,
    request: TextPublishRequest | MediaPublishRequest,
    photoIds: readonly string[],
    accessToken: string,
  ): Promise<PublishResult> {
    const message = facebookMessage(request);
    const create = facebookRequests.createPost(request, photoIds, { accessToken });
    let postId: string;
    try {
      postId = (await call(context, create, accessToken, IdSchema, "the post")).id;
    } catch (error) {
      if (!lostInTransit(context, error)) {
        throw error;
      }
      if (message === "" && photoIds.length === 0) {
        throw unconfirmed(error, "The post");
      }
      const found = await postedAnyway(
        context,
        request.externalId,
        { message, photoIds },
        accessToken,
      );
      if (found === null) {
        throw error;
      }
      context.logger.warn({ postId: found.id }, "the feed post failed in transit but took effect");
      context.record({
        response: {
          ...(photoIds.length === 0 ? {} : { photo_ids: [...photoIds] }),
          post_id: found.id,
          recovered: true,
        },
      });
      return {
        pending: false,
        externalId: found.id,
        permalink: facebookPostPermalink(found.id, found.permalink_url),
      };
    }
    context.record({
      response: { ...(photoIds.length === 0 ? {} : { photo_ids: [...photoIds] }), post_id: postId },
    });
    return {
      pending: false,
      externalId: postId,
      permalink: await postPermalink(context, postId, accessToken),
    };
  }

  async function publishCarousel(
    context: PublishContext,
    request: MediaPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const photoIds: string[] = [];
    // Unpublished photos: a failure here leaves nothing on the Page, and a retry uploads them
    // again.
    for (const item of request.media) {
      const upload = facebookRequests.uploadPhoto(
        request.externalId,
        item,
        { published: false },
        { accessToken },
      );
      const photo = await call(context, upload, accessToken, PhotoSchema, "the photo upload");
      photoIds.push(photo.id);
      context.record({ response: { photo_ids: [...photoIds] } });
    }
    return publishFeedPost(context, request, photoIds, accessToken);
  }

  async function publishPhotoStory(
    context: PublishContext,
    request: MediaPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const [item] = request.media;
    if (item === undefined) {
      throw PublishFailure.of("invalid_media", "A story carries one photo or video.", {
        retryable: false,
      });
    }
    const pageId = request.externalId;
    const upload = facebookRequests.uploadPhoto(
      pageId,
      item,
      { published: false },
      { accessToken },
    );
    const photo = await call(context, upload, accessToken, PhotoSchema, "the photo upload");
    context.record({ response: { photo_id: photo.id } });

    const publish = facebookRequests.photoStory(pageId, photo.id, { accessToken });
    let postId: string;
    try {
      const story = await call(context, publish, accessToken, StoryPostSchema, "the story");
      if (story.success !== true || story.post_id === undefined) {
        throw PublishFailure.of("transient", "The platform did not confirm the story.");
      }
      postId = story.post_id;
    } catch (error) {
      if (!lostInTransit(context, error)) {
        throw error;
      }
      const stories = await readStories(context, pageId, accessToken);
      const found =
        stories === null ? null : findSentPhotoStory(stories, context.post.attemptStartedAt);
      if (found?.post_id === undefined) {
        throw error;
      }
      context.logger.warn({ postId: found.post_id }, "the story failed in transit but took effect");
      context.record({ response: { photo_id: photo.id, post_id: found.post_id, recovered: true } });
      return {
        pending: false,
        containerId: photo.id,
        externalId: found.post_id,
        permalink: facebookPostPermalink(found.post_id, found.url),
      };
    }
    context.record({ response: { photo_id: photo.id, post_id: postId } });
    return {
      pending: false,
      containerId: photo.id,
      externalId: postId,
      permalink: await storyPermalink(context, pageId, postId, accessToken),
    };
  }

  async function publishVideoStory(
    context: PublishContext,
    request: MediaPublishRequest,
    accessToken: string,
  ): Promise<PublishResult> {
    const [item] = request.media;
    if (item === undefined) {
      throw PublishFailure.of("invalid_media", "A story carries one photo or video.", {
        retryable: false,
      });
    }
    const pageId = request.externalId;
    const start = facebookRequests.startUpload(pageId, { accessToken }, "video_stories");
    const started = await call(context, start, accessToken, StartSchema, "the upload start");
    const videoId = started.video_id;
    context.record({ response: { video_id: videoId } });

    const upload = facebookRequests.uploadFromUrl(videoId, item.url, { accessToken });
    await metaCall(context, options, upload.step, () => rupload.send(upload, context.signal));
    context.record({ response: { video_id: videoId, upload: "complete" } });

    const finish = facebookRequests.finishStoryUpload(pageId, videoId, { accessToken });
    let postId: string | undefined;
    try {
      const finished = await call(
        context,
        finish,
        accessToken,
        StoryPostSchema,
        "the upload finish",
      );
      if (finished.success !== true) {
        throw PublishFailure.of("transient", "The platform did not confirm the story.");
      }
      postId = finished.post_id;
    } catch (error) {
      // As for a Reel: a finish lost in transit may still have published the story.
      if (lostInTransit(context, error) && (await finishedAnyway(context, videoId, accessToken))) {
        context.logger.warn({ videoId }, "the story finish failed in transit but took effect");
      } else {
        throw error;
      }
    }
    context.record({
      response: {
        video_id: videoId,
        upload: "complete",
        finish: "accepted",
        ...(postId === undefined ? {} : { post_id: postId }),
      },
    });
    return { pending: true, containerId: videoId, externalId: postId ?? videoId };
  }

  /**
   * The status of a Page video whose upload was lost in transit: looked for among the Page's
   * videos, then polled once found. Failed, without a retry, when it has not appeared within
   * `FACEBOOK_UNCONFIRMED_VIDEO_WAIT_MS` of the attempt.
   */
  async function unconfirmedVideoStatus(
    context: PublishContext,
    kind: FacebookVideoKind,
    accessToken: string,
  ): Promise<StatusResult> {
    const pageId = context.channel.externalId;
    const sent = sentVideoOf(context.caption().text, context.post.options);
    const found =
      pageId === null ? undefined : await uploadedAnyway(context, pageId, sent, accessToken);
    if (found === null || found === undefined) {
      const waited = context.now().getTime() - context.post.attemptStartedAt.getTime();
      context.record({ response: { upload: "unconfirmed", found: false } });
      if (waited < FACEBOOK_UNCONFIRMED_VIDEO_WAIT_MS) {
        return { state: "pending" };
      }
      return {
        state: "failed",
        error: publishError(
          "transient",
          "The video upload failed in transit and the video did not appear on the Page; check the Page before publishing it again.",
          { retryable: false, platformCode: "unconfirmed_upload" },
        ),
      };
    }
    context.logger.warn(
      { videoId: found.id },
      "the video upload failed in transit but took effect",
    );
    const video = await readVideo(
      context,
      facebookRequests.videoStatus(found.id, { accessToken }),
      accessToken,
    );
    const result = facebookStatusOf(found.id, video, kind);
    context.record({
      response: { video_id: found.id, recovered: true, state: result.state },
    });
    // Pending: later polls read the video found from now on.
    return result.state === "pending" ? { state: "pending", containerId: found.id } : result;
  }

  return {
    platform: "facebook",

    async validate(context): Promise<AdapterIssue[]> {
      const request = await context.publishRequest();
      return [
        ...validateFacebookRequest(request, videoFacts(context.media)),
        ...context.caption().issues.map((issue) => ({ field: "caption", message: issue.message })),
      ];
    },

    async publish(context): Promise<PublishResult> {
      requireApp();
      const { accessToken } = await credentialsOf(context, options);
      const asked = await context.publishRequest();
      const request = facebookPublishRequest(asked, videoFacts(context.media));
      if (request.format !== asked.format) {
        context.logger.info(
          { format: request.format },
          "the Reel does not fit the Page Reels limits; it goes out as a Page video",
        );
      }
      if (isVideoRequest(request)) {
        // Throws `invalid_media` for a video post without a video.
        videoOf(context.media);
      }
      const plan = buildFacebookPublish({
        request,
        media: videoFacts(context.media),
        accessToken,
      });
      context.record({ request: plan as unknown as JsonObject });

      switch (request.format) {
        case "reel":
          return publishReel(context, request, accessToken);
        case "video":
          return publishVideo(context, request, accessToken);
        case "image":
          return publishPhoto(context, request, accessToken);
        case "carousel":
          return publishCarousel(context, request, accessToken);
        case "story":
          return request.media[0]?.type === "video"
            ? publishVideoStory(context, request, accessToken)
            : publishPhotoStory(context, request, accessToken);
        case "text":
          return publishFeedPost(context, request, [], accessToken);
      }
    },

    async status(context): Promise<StatusResult> {
      requireApp();
      const kind = videoKindOf(context.media);
      if (kind === null) {
        // Photo, multi-photo and text posts and photo stories are published by `publish`.
        const postId = context.post.externalId;
        if (postId === null) {
          throw PublishFailure.of("permanent", "The post has no published id to check.", {
            retryable: false,
          });
        }
        return {
          state: "published",
          externalId: postId,
          permalink: facebookPostPermalink(postId, undefined),
        };
      }
      const videoId = context.post.externalContainerId ?? context.post.externalId;
      if (videoId === null) {
        throw PublishFailure.of("permanent", "The post has no uploaded video to check.", {
          retryable: false,
        });
      }
      const { accessToken } = await credentialsOf(context, options);
      if (videoId === FACEBOOK_UNCONFIRMED_VIDEO) {
        return unconfirmedVideoStatus(context, kind, accessToken);
      }
      const video = await readVideo(
        context,
        facebookRequests.videoStatus(videoId, { accessToken }),
        accessToken,
      );
      let result = facebookStatusOf(videoId, video, kind);
      if (result.state === "published" && kind === "story") {
        const postId = context.post.externalId ?? videoId;
        const pageId = context.channel.externalId;
        result = {
          state: "published",
          permalink:
            pageId === null
              ? facebookPostPermalink(postId, undefined)
              : await storyPermalink(context, pageId, postId, accessToken),
        };
      }
      context.record({
        response: {
          video_id: videoId,
          state: result.state,
          ...(video.status === undefined ? {} : { status: video.status as JsonObject }),
          ...(result.permalink === undefined ? {} : { permalink: result.permalink }),
        },
      });
      return result;
    },
  };
}
