#!/usr/bin/env bash
# Nightly backups of the Loomcast database.
#
#   backup.sh run    (default) wait until BACKUP_AT (HH:MM, UTC), back up, repeat every day
#   backup.sh once   back up now and exit
#   backup.sh next   print when the next scheduled backup runs, then exit
#   backup.sh prune  delete handed-over files that are in Google Drive, then exit
#
# A backup is a custom-format pg_dump (-Fc -Z6) written to BACKUP_DIR/daily/ under a temporary
# name, checked with pg_restore --list, renamed, and given a .sha256 file. On BACKUP_WEEKLY_DAY
# (default 7, Sunday) it is also kept in BACKUP_DIR/weekly/. Rotation keeps the newest
# BACKUP_KEEP_DAILY daily and BACKUP_KEEP_WEEKLY weekly backups and deletes only files whose
# names match loomcast-<stamp>.dump(.sha256) in those two directories. A successful run writes
# BACKUP_DIR/last-success.json; a failed one writes last-failure.json and calls the alert
# webhook when ALERT_WEBHOOK_URL is set.
#
# Off-site copy: with BACKUP_UPLOAD=true (or `auto` and BACKUP_S3_ENDPOINT set) the new backup is
# uploaded to s3://$BACKUP_S3_BUCKET/daily/ (and weekly/ for the weekly copy) with its checksum,
# and the stored size is checked. With BACKUP_AGE_RECIPIENT set (age public keys, separated by
# commas) it is encrypted with age first and only the .age file leaves the host. Old objects are
# removed by the bucket's lifecycle rule, never by this script.
#
# Google Drive hand-over: with BACKUP_DRIVE=true the new backup is also encrypted with age (for
# BACKUP_AGE_RECIPIENT, which is then required) into BACKUP_DIR/drive/<name>.age, mode 0644, and
# listed in drive/index.json with its size, SHA-256 and whether it is the weekly copy. The api
# copies the listed files to the owner's Google Drive (Settings > Storage & archive). The newest
# BACKUP_DRIVE_KEEP (default 3) encrypted files not yet in Drive stay here (in Drive-only mode,
# below, every one stays until it is in Drive). A handed-over file is
# deleted here once the api recorded that backup (by name, the dump's time; both kinds for a weekly
# copy) in Drive, checked in the database (drive_backup_uploads) every few minutes. A second
# encryption of the same dump carries the same name, so a backup already in Drive also counts. The
# directory is 0711: the api opens files by the names in the list and cannot list it, and
# nothing unencrypted is ever put there.
#
# Drive only: with BACKUP_KEEP_LOCAL=false (which needs BACKUP_DRIVE=true) no plain backup is kept
# on this host. Each new dump is deleted once its encrypted copy is handed over, and plain backups
# left in daily/ and weekly/ by earlier runs are encrypted, handed over and deleted the same way.
# The encrypted copies then leave the host once they are in Drive.
#
# BACKUP_NOW (epoch seconds) replaces the clock for naming and rotation; the drill uses it.
set -euo pipefail

# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "$0")")/lib.sh"

BACKUP_AT=${BACKUP_AT:-02:30}
BACKUP_KEEP_DAILY=${BACKUP_KEEP_DAILY:-14}
BACKUP_KEEP_WEEKLY=${BACKUP_KEEP_WEEKLY:-8}
BACKUP_WEEKLY_DAY=${BACKUP_WEEKLY_DAY:-7}
BACKUP_UPLOAD=${BACKUP_UPLOAD:-auto}
BACKUP_DRIVE=${BACKUP_DRIVE:-false}
BACKUP_DRIVE_KEEP=${BACKUP_DRIVE_KEEP:-3}
BACKUP_KEEP_LOCAL=${BACKUP_KEEP_LOCAL:-true}

usage() {
  sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
}

check_backup_at() {
  [[ $BACKUP_AT =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]] || die "BACKUP_AT must be HH:MM in UTC (got '$BACKUP_AT')"
}

# Prints the epoch of the next BACKUP_AT strictly after the given epoch.
next_run_epoch() {
  local now=$1 hour minute day target
  check_backup_at
  hour=$((10#${BASH_REMATCH[1]}))
  minute=$((10#${BASH_REMATCH[2]}))
  day=$((now - now % 86400))
  target=$((day + hour * 3600 + minute * 60))
  if [ "$target" -le "$now" ]; then
    target=$((target + 86400))
  fi
  printf '%s\n' "$target"
}

# Lists backup names (not paths) in a directory, oldest first.
list_backups() {
  local dir=$1 path name
  for path in "$dir"/loomcast-*.dump; do
    [ -f "$path" ] || continue
    name=${path##*/}
    if [[ $name =~ $BACKUP_NAME_RE ]]; then
      printf '%s\n' "$name"
    fi
  done | sort
}

# Keeps the newest $2 backups in directory $1 and deletes the rest with their checksums.
rotate_dir() {
  local dir=$1 keep=$2 names count remove name path
  names=$(list_backups "$dir")
  count=$(printf '%s' "$names" | grep -c . || true)
  remove=$((count - keep))
  if [ "$remove" -gt 0 ]; then
    while IFS= read -r name; do
      log "rotation: deleting ${dir##*/}/$name"
      rm -f -- "$dir/$name" "$dir/$name.sha256"
    done < <(printf '%s\n' "$names" | head -n "$remove")
  fi
  # Checksums whose backup is gone (for example after a manual delete).
  for path in "$dir"/loomcast-*.dump.sha256; do
    [ -f "$path" ] || continue
    name=${path##*/}
    name=${name%.sha256}
    if [[ $name =~ $BACKUP_NAME_RE ]] && [ ! -e "$dir/$name" ]; then
      rm -f -- "$path"
    fi
  done
}

# Whether this run uploads. `auto` uploads when an endpoint is configured.
upload_enabled() {
  case "$BACKUP_UPLOAD" in
    auto) [ -n "${BACKUP_S3_ENDPOINT:-}" ] ;;
    *) is_true "$BACKUP_UPLOAD" ;;
  esac
}

# Prints the age recipient arguments for BACKUP_AGE_RECIPIENT, one per line.
age_recipient_args() {
  local recipient
  local -a recipients
  IFS=, read -r -a recipients <<<"${BACKUP_AGE_RECIPIENT:-}"
  for recipient in "${recipients[@]}"; do
    recipient=$(printf '%s' "$recipient" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
    [ -z "$recipient" ] || printf -- '-r\n%s\n' "$recipient"
  done
}

# Uploads daily/$1 (and the weekly copy when $2 is true). Sets UPLOADED_KEY and ENCRYPTED.
upload_backup() {
  local name=$1 weekly_copy=$2 source object key sum size stored stage
  local -a age_args
  s3_env
  source=$BACKUP_DIR/daily/$name
  stage=$BACKUP_DIR/.staging
  mapfile -t age_args < <(age_recipient_args)

  if [ "${#age_args[@]}" -gt 0 ]; then
    mkdir -p "$stage"
    rm -f -- "$stage"/loomcast-*.dump.age
    object=$stage/$name.age
    age --encrypt "${age_args[@]}" --output "$object" "$source" || die "age encryption failed"
    ENCRYPTED=true
  else
    log "warning: BACKUP_AGE_RECIPIENT is not set; uploading the backup unencrypted"
    object=$source
    ENCRYPTED=false
  fi

  key=daily/${object##*/}
  sum=$(sha256sum "$object" | cut -d' ' -f1)
  size=$(wc -c <"$object" | tr -d ' ')
  log "uploading $key ($size bytes) to bucket $BACKUP_S3_BUCKET"
  s3 s3 cp --only-show-errors --no-progress "$object" "s3://$BACKUP_S3_BUCKET/$key" ||
    die "upload of $key failed"
  printf '%s  %s\n' "$sum" "${object##*/}" |
    s3 s3 cp --only-show-errors - "s3://$BACKUP_S3_BUCKET/$key.sha256" ||
    die "upload of $key.sha256 failed"
  stored=$(s3 s3api head-object --bucket "$BACKUP_S3_BUCKET" --key "$key" --query ContentLength --output text) ||
    die "could not read back $key"
  [ "$stored" = "$size" ] || die "stored size of $key is $stored bytes, expected $size"

  if [ "$weekly_copy" = true ]; then
    s3 s3 cp --only-show-errors "s3://$BACKUP_S3_BUCKET/$key" "s3://$BACKUP_S3_BUCKET/weekly/${object##*/}" ||
      die "weekly copy of $key failed"
    s3 s3 cp --only-show-errors "s3://$BACKUP_S3_BUCKET/$key.sha256" "s3://$BACKUP_S3_BUCKET/weekly/${object##*/}.sha256" ||
      die "weekly copy of $key.sha256 failed"
  fi
  [ "$object" = "$source" ] || rm -f -- "$object"
  UPLOADED_KEY=$key
  log "upload complete: $key"
}

# Whether plain backups are kept on this host (BACKUP_KEEP_LOCAL, default true).
keep_local() {
  case "$BACKUP_KEEP_LOCAL" in
    false | FALSE | 0 | no | off) return 1 ;;
    *) return 0 ;;
  esac
}

# Encrypts the plain backup $2 into drive/$1.age for the api's Google Drive copy (see the
# header). $3: epoch of the backup, $4: whether it is also the weekly copy.
encrypt_for_drive() {
  local name=$1 source=$2 at=$3 weekly_copy=$4 dir object tmp sum size
  local -a age_args
  mapfile -t age_args < <(age_recipient_args)
  [ "${#age_args[@]}" -gt 0 ] || die "BACKUP_DRIVE needs BACKUP_AGE_RECIPIENT: backups leave this host encrypted only"
  dir=$BACKUP_DIR/drive
  mkdir -p "$dir"
  chmod 0711 "$dir"
  rm -f -- "${dir:?}"/loomcast-*.dump.age.tmp

  object=$dir/$name.age
  tmp=$object.tmp
  if ! age --encrypt "${age_args[@]}" --output "$tmp" "$source"; then
    rm -f -- "${tmp:?}"
    die "age encryption for Google Drive failed"
  fi
  chmod 0644 "$tmp"
  mv -f -- "$tmp" "$object"
  sum=$(sha256sum "$object" | cut -d' ' -f1)
  size=$(wc -c <"$object" | tr -d ' ')
  jq -n --arg file "$name.age" --arg at "$(epoch_fmt "$at" %Y-%m-%dT%H:%M:%SZ)" \
    --argjson bytes "$size" --arg sha256 "$sum" --argjson weekly "$weekly_copy" \
    '{file: $file, at: $at, bytes: $bytes, sha256: $sha256, weekly: $weekly}' |
    write_atomic "$object.meta.json" 600
  log "handed over for Google Drive: drive/$name.age ($size bytes)"
}

# Epoch seconds of a backup named loomcast-<YYYYmmddTHHMMSSZ>.dump.
name_epoch() {
  local stamp=${1#loomcast-}
  stamp=${stamp%%.*}
  date -u -d "${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}" +%s 2>/dev/null ||
    date -u -j -f %Y%m%dT%H%M%SZ "$stamp" +%s
}

# Deletes the plain backup $1 (a checked name) and its checksum from daily/ and weekly/.
delete_plain() {
  local name=${1:?}
  [[ $name =~ $BACKUP_NAME_RE ]] || die "refusing to delete '$name': not a backup name"
  rm -f -- "${BACKUP_DIR:?}/daily/$name" "${BACKUP_DIR:?}/daily/$name.sha256" \
    "${BACKUP_DIR:?}/weekly/$name" "${BACKUP_DIR:?}/weekly/$name.sha256"
}

# Deletes the handed-over file $1 (loomcast-<stamp>.dump.age) and its metadata from drive/.
delete_handed_over() {
  local name=${1:?}
  [[ ${name%.age} =~ $BACKUP_NAME_RE ]] || die "refusing to delete '$name': not a hand-over name"
  rm -f -- "${BACKUP_DIR:?}/drive/$name" "${BACKUP_DIR:?}/drive/$name.meta.json"
}

# Drive only: encrypts the plain backups earlier runs left in daily/ and weekly/, hands them
# over and deletes them. One already in Drive is only deleted. A backup whose checksum file does
# not match is left alone.
handover_backlog() {
  local name path expected weekly_flag confirmed need
  confirmed=$(drive_confirmed 2>/dev/null) || confirmed=
  for name in $( (
    list_backups "$BACKUP_DIR/daily"
    list_backups "$BACKUP_DIR/weekly"
  ) | sort -u); do
    path=$BACKUP_DIR/daily/$name
    [ -f "$path" ] || path=$BACKUP_DIR/weekly/$name
    if [ -f "$path.sha256" ]; then
      expected=$(cut -d' ' -f1 <"$path.sha256")
      if [ "$(sha256sum "$path" | cut -d' ' -f1)" != "$expected" ]; then
        log "warning: ${path#"$BACKUP_DIR"/} does not match its checksum; left on this host"
        continue
      fi
    fi
    weekly_flag=false
    [ -f "$BACKUP_DIR/weekly/$name" ] && weekly_flag=true
    need=1
    [ "$weekly_flag" = true ] && need=2
    if in_drive "$confirmed" "$name.age" "$need"; then
      log "drive only: $name is already in Google Drive"
    elif [ ! -e "$BACKUP_DIR/drive/$name.age" ]; then
      encrypt_for_drive "$name" "$path" "$(name_epoch "$name")" "$weekly_flag"
    fi
    delete_plain "$name"
    log "drive only: deleted the plain backup $name from this host"
  done
}

# Whether a weekly copy was already handed over on day $1 (YYYYmmdd), for Drive-only runs.
weekly_handed_over() {
  local meta
  for meta in "$BACKUP_DIR"/drive/loomcast-"$1"T*.dump.age.meta.json; do
    [ -f "$meta" ] || continue
    if jq -e '.weekly' "$meta" >/dev/null 2>&1; then return 0; fi
  done
  return 1
}

# Prints "<name> <kinds>" for every backup the api recorded in Drive. The name is the dump's time,
# so another encryption of the same dump counts too. Fails when the database cannot be read (for
# example before the api's migrations ran).
drive_confirmed() {
  psql -X -q -At -v ON_ERROR_STOP=1 -F ' ' -c \
    "select name, count(distinct kind) from drive_backup_uploads group by name"
}

# Whether "<name> <kinds>" lines in $1 hold backup $2 with at least $3 kinds.
in_drive() {
  printf '%s\n' "$1" | awk -v n="$2" -v k="$3" '$1 == n && $2 >= k { found = 1 } END { exit !found }'
}

# Lists the handed-over file names in drive/, oldest first.
handed_over_names() {
  local path name
  for path in "$BACKUP_DIR"/drive/loomcast-*.dump.age; do
    [ -f "$path" ] || continue
    name=${path##*/}
    if [[ ${name%.age} =~ $BACKUP_NAME_RE ]]; then printf '%s\n' "$name"; fi
  done | sort
}

# Deletes handed-over files whose backup the api recorded in Google Drive (by name, both kinds for
# a weekly copy), keeps at most $1 of the rest (the newest), and rewrites the list.
refresh_drive() {
  local keep=$1 dir=$BACKUP_DIR/drive confirmed meta name need names count remove
  [ -d "$dir" ] || return 0
  if [ -n "$(handed_over_names)" ]; then
    if confirmed=$(drive_confirmed 2>/dev/null); then
      for name in $(handed_over_names); do
        meta=$dir/$name.meta.json
        [ -f "$meta" ] || continue
        need=1
        [ "$(jq -r .weekly "$meta")" = true ] && need=2
        if in_drive "$confirmed" "$name" "$need"; then
          delete_handed_over "$name"
          log "drive hand-over: drive/$name is in Google Drive; deleted here"
        fi
      done
    else
      log "warning: could not read the Drive copies from the database; nothing deleted"
    fi
  fi

  # Drive only: a file not yet in Drive is the only copy, so none is deleted for the cap (the api
  # alerts when a backup stays out of Drive for hours).
  keep_local || keep=1000000
  names=$(handed_over_names)
  count=$(printf '%s' "$names" | grep -c . || true)
  remove=$((count - keep))
  if [ "$remove" -gt 0 ]; then
    while IFS= read -r name; do
      log "warning: drive/$name was never copied to Google Drive; deleting it (BACKUP_DRIVE_KEEP=$keep)"
      delete_handed_over "$name"
    done < <(printf '%s\n' "$names" | head -n "$remove")
    alert "Loomcast backups are not reaching Google Drive" \
      "$remove encrypted backup(s) never copied to Google Drive were deleted from the server. Check Settings > Storage & archive > Database backups."
  fi
  for meta in "$dir"/loomcast-*.dump.age.meta.json; do
    [ -f "$meta" ] || continue
    name=${meta##*/}
    name=${name%.meta.json}
    [ -e "$dir/$name" ] || delete_handed_over "$name"
  done
  for name in $(handed_over_names); do
    if [ -f "$dir/$name.meta.json" ]; then cat -- "$dir/$name.meta.json"; fi
  done | jq -s '{version: 1, files: .}' | write_atomic "$dir/index.json" 644
}

# One pruning pass outside a backup: skipped while a backup holds the lock.
prune_once() {
  is_true "$BACKUP_DRIVE" || return 0
  [ -d "$BACKUP_DIR/drive" ] || return 0
  pg_env
  require_count BACKUP_DRIVE_KEEP "$BACKUP_DRIVE_KEEP"
  umask 077
  exec 8>"$BACKUP_DIR/.lock"
  flock -n 8 || return 0
  refresh_drive "$((10#$BACKUP_DRIVE_KEEP))"
}

# With BACKUP_DRIVE off, nothing is handed over: earlier hand-over files are removed.
clear_drive() {
  local dir=$BACKUP_DIR/drive
  [ -d "$dir" ] || return 0
  rm -f -- "$dir"/loomcast-*.dump.age "$dir"/loomcast-*.dump.age.tmp "$dir"/loomcast-*.dump.age.meta.json "$dir/index.json"
}

backup_once() {
  local now stamp day name daily weekly tmp sum bytes started weekly_copy=false local_file
  local -a drive_recipients
  UPLOADED_KEY=
  ENCRYPTED=false
  DRIVE_FILE=

  pg_env
  check_backup_dir
  require_count BACKUP_KEEP_DAILY "$BACKUP_KEEP_DAILY"
  require_count BACKUP_KEEP_WEEKLY "$BACKUP_KEEP_WEEKLY"
  [[ $BACKUP_WEEKLY_DAY =~ ^[1-7]$ ]] || die "BACKUP_WEEKLY_DAY must be 1 (Monday) to 7 (Sunday)"
  case "$BACKUP_UPLOAD" in
    auto | false | FALSE | 0 | no | off) ;;
    *)
      is_true "$BACKUP_UPLOAD" || die "BACKUP_UPLOAD must be true, false or auto (got '$BACKUP_UPLOAD')"
      [ -n "${BACKUP_S3_ENDPOINT:-}" ] || die "BACKUP_UPLOAD is true but BACKUP_S3_ENDPOINT is not set"
      ;;
  esac

  if ! keep_local && ! is_true "$BACKUP_DRIVE"; then
    die "BACKUP_KEEP_LOCAL=false needs BACKUP_DRIVE=true: a backup must leave this host before it is deleted"
  fi
  case "$BACKUP_DRIVE" in
    false | FALSE | 0 | no | off | "") ;;
    *)
      is_true "$BACKUP_DRIVE" || die "BACKUP_DRIVE must be true or false (got '$BACKUP_DRIVE')"
      require_count BACKUP_DRIVE_KEEP "$BACKUP_DRIVE_KEEP"
      mapfile -t drive_recipients < <(age_recipient_args)
      [ "${#drive_recipients[@]}" -gt 0 ] || die "BACKUP_DRIVE needs BACKUP_AGE_RECIPIENT: backups leave this host encrypted only"
      ;;
  esac

  umask 077
  daily=$BACKUP_DIR/daily
  weekly=$BACKUP_DIR/weekly
  mkdir -p "$daily" "$weekly"

  # One backup at a time, even when an operator runs `once` next to the scheduled loop.
  exec 9>"$BACKUP_DIR/.lock"
  flock -n 9 || die "another backup is running"

  # Partial dumps left by a container that was killed mid-run.
  rm -f -- "$daily"/loomcast-*.dump.tmp "$daily"/loomcast-*.dump.tmp.log

  started=$(date -u +%s)
  now=$(now_epoch)
  stamp=$(epoch_fmt "$now" %Y%m%dT%H%M%SZ)
  day=$(epoch_fmt "$now" %Y%m%d)
  name=loomcast-$stamp.dump
  tmp=$daily/$name.tmp
  [ ! -e "$daily/$name" ] || die "a backup named $name already exists"

  log "dumping database '$PGDATABASE' on $PGHOST:$PGPORT to daily/$name"
  trap 'rm -f -- "$tmp" "$tmp.log"' EXIT
  if ! pg_dump --format=custom --compress=6 --no-password --file="$tmp" 2>"$tmp.log"; then
    cat "$tmp.log" >&2
    die "pg_dump failed: $(tail -n 1 "$tmp.log")"
  fi
  cat "$tmp.log" >&2
  [ -s "$tmp" ] || die "pg_dump wrote an empty file"
  pg_restore --list "$tmp" >/dev/null || die "the dump is not a readable archive"
  mv -- "$tmp" "$daily/$name"
  rm -f -- "$tmp.log"
  trap - EXIT

  sum=$(sha256sum "$daily/$name" | cut -d' ' -f1)
  printf '%s  %s\n' "$sum" "$name" | write_atomic "$daily/$name.sha256" 600
  bytes=$(wc -c <"$daily/$name" | tr -d ' ')
  log "dump complete: $bytes bytes, sha256 $sum"

  # Weekly copy: one per week, taken from the first backup on the configured weekday. A hard
  # link costs no space; copy when the filesystem refuses links. Drive only: the copy is marked
  # weekly in the hand-over list instead.
  if keep_local; then
    if [ "$(epoch_fmt "$now" %u)" = "$BACKUP_WEEKLY_DAY" ] &&
      ! compgen -G "$weekly/loomcast-${day}T*.dump" >/dev/null; then
      ln -- "$daily/$name" "$weekly/$name" 2>/dev/null || cp -p -- "$daily/$name" "$weekly/$name"
      cp -p -- "$daily/$name.sha256" "$weekly/$name.sha256"
      weekly_copy=true
      log "weekly copy: weekly/$name"
    fi
    rotate_dir "$daily" "$((10#$BACKUP_KEEP_DAILY))"
    rotate_dir "$weekly" "$((10#$BACKUP_KEEP_WEEKLY))"
  elif [ "$(epoch_fmt "$now" %u)" = "$BACKUP_WEEKLY_DAY" ] && ! weekly_handed_over "$day"; then
    weekly_copy=true
  fi

  if upload_enabled; then
    upload_backup "$name" "$weekly_copy"
  else
    log "upload disabled (BACKUP_UPLOAD=$BACKUP_UPLOAD); no object storage copy"
  fi

  local_file=daily/$name
  if is_true "$BACKUP_DRIVE"; then
    encrypt_for_drive "$name" "$daily/$name" "$now" "$weekly_copy"
    DRIVE_FILE=drive/$name.age
    if ! keep_local; then
      # The new backup is handed over, so neither it nor the older plain ones stay here.
      handover_backlog
      local_file=$DRIVE_FILE
    fi
    refresh_drive "$((10#$BACKUP_DRIVE_KEEP))"
  else
    clear_drive
  fi

  jq -n \
    --arg at "$(epoch_fmt "$now" %Y-%m-%dT%H:%M:%SZ)" \
    --argjson bytes "$bytes" \
    --arg sha256 "$sum" \
    --arg file "$local_file" \
    --argjson weekly "$weekly_copy" \
    --arg uploaded "$UPLOADED_KEY" \
    --argjson encrypted "$ENCRYPTED" \
    --arg drive "$DRIVE_FILE" \
    --argjson durationSeconds "$(($(date -u +%s) - started))" \
    '{at: $at, bytes: $bytes, sha256: $sha256, file: $file, weekly: $weekly,
      uploaded: (if $uploaded == "" then null else $uploaded end), encrypted: $encrypted,
      drive: (if $drive == "" then null else $drive end),
      durationSeconds: $durationSeconds}' |
    write_atomic "$BACKUP_DIR/last-success.json" 644
  rm -f -- "$BACKUP_DIR/last-failure.json"
  log "backup succeeded: $local_file"
}

# Runs one backup in a subshell so a failure is reported without stopping the schedule. The
# result goes to RUN_STATUS: calling this in a condition would switch off errexit inside it.
RUN_STATUS=0
run_once() {
  local errors reason
  errors=$(mktemp)
  set +e
  (
    set -e
    BACKUP_ERROR_FILE=$errors backup_once
  )
  RUN_STATUS=$?
  set -e
  if [ "$RUN_STATUS" -ne 0 ]; then
    reason=$(head -n 1 "$errors" 2>/dev/null || true)
    reason=${reason:-exit status $RUN_STATUS}
    if [ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ]; then
      jq -n --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg error "$reason" '{at: $at, error: $error}' |
        write_atomic "$BACKUP_DIR/last-failure.json" 644 || true
    fi
    alert "Loomcast backup failed" "$reason"
  fi
  rm -f -- "$errors"
}

run_loop() {
  local next now wait sleeper=
  trap 'log "stopping"; [ -n "$sleeper" ] && kill "$sleeper" 2>/dev/null; exit 0' TERM INT
  check_backup_at
  if keep_local; then
    log "scheduler started: daily at $BACKUP_AT UTC, keeping $BACKUP_KEEP_DAILY daily and $BACKUP_KEEP_WEEKLY weekly backups"
  else
    log "scheduler started: daily at $BACKUP_AT UTC, Drive only: no backup is kept on this host once it is in Google Drive"
  fi
  while true; do
    next=$(next_run_epoch "$(date -u +%s)")
    log "next backup at $(epoch_fmt "$next" %Y-%m-%dT%H:%M:%SZ)"
    # Wake at least every five minutes so clock changes are picked up.
    while now=$(date -u +%s) && [ "$now" -lt "$next" ]; do
      # Handed-over files leave the host soon after the api copied them to Google Drive.
      (prune_once) || log "warning: pruning the Google Drive hand-over failed"
      wait=$((next - now))
      [ "$wait" -le 300 ] || wait=300
      sleep "$wait" &
      sleeper=$!
      wait "$sleeper" || true
      sleeper=
    done
    run_once
    [ "$RUN_STATUS" -eq 0 ] || log "backup failed; next attempt at the next scheduled time"
  done
}

case "${1:-run}" in
  run) run_loop ;;
  once)
    run_once
    exit "$RUN_STATUS"
    ;;
  prune)
    prune_once
    ;;
  next)
    check_backup_at
    now=$(now_epoch)
    epoch_fmt "$(next_run_epoch "$now")" %Y-%m-%dT%H:%M:%SZ
    ;;
  -h | --help | help) usage ;;
  *)
    usage >&2
    exit 2
    ;;
esac
