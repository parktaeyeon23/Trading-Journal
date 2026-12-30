import { create } from 'zustand'

/** The deletion that can still be undone from the toast (kept outside screens so it survives navigation). */
interface DeletedState {
  last: { ids: string[]; text: string } | null
  show: (ids: string[], text: string) => void
  clear: () => void
}

export const useDeleted = create<DeletedState>((set) => ({
  last: null,
  show: (ids, text) => set({ last: { ids, text } }),
  clear: () => set({ last: null }),
}))
