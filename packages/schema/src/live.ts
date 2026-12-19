/** Transient presence uses positions relative to anchors in the layout,
 * so a pointer on a stop follows the same stop on a smaller screen. */
export type Cursor = { anchor: string; x: number; y: number };
export type Peer = { id: string; name: string; cursor: Cursor | null; editing: string | null; revision?: string; title?: string };
export type RoomMessage = { id: string; sender: string; name: string; text: string; createdAt: string };
