import { createContext, useContext } from "react";

/** What the Sources card offers the run rows inside it, such as "Upload the video instead". */
export interface SourceActions {
  /** Opens the file picker of the card's Upload button. */
  pickFile: () => void;
}

export const SourceActionsContext = createContext<SourceActions | null>(null);

/** The Sources card's actions, or null for a run row outside it (a Chat run card). */
export function useSourceActions(): SourceActions | null {
  return useContext(SourceActionsContext);
}
