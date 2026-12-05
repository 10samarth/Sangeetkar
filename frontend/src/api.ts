import type { Lyric, Melody, Section, Session, SessionDraft, Song } from './types'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : `Local server returned HTTP ${response.status}.`)
  }
  return response.json() as Promise<T>
}
function form(file: File) {
  const data = new FormData()
  data.append('file', file)
  return data
}
export const api = {
  songs: () => request<Song[]>('/api/songs'),
  upload: (file: File) => request<Song>('/api/songs', { method: 'POST', body: form(file) }),
  retry: (id: string) => request<Song>(`/api/songs/${id}/retry`, { method: 'POST' }),
  deleteSong: (id: string) => request<{ ok: boolean }>(`/api/songs/${id}`, { method: 'DELETE' }),
  melody: (id: string, signal?: AbortSignal) => request<Melody>(`/api/songs/${id}/melody`, { signal, cache: 'no-store' }),
  deleteSection: (id: string, start: number) =>
    request<Section[]>(`/api/songs/${id}/sections/${Math.round(start * 1000)}`, { method: 'DELETE' }),
  lyrics: (id: string, signal?: AbortSignal) => request<Lyric[]>(`/api/songs/${id}/lyrics`, { signal }),
  addLyrics: (id: string, file: File) => request<Lyric[]>(`/api/songs/${id}/lyrics`, { method: 'PUT', body: form(file) }),
  clearLyrics: (id: string) => request<Lyric[]>(`/api/songs/${id}/lyrics`, { method: 'DELETE' }),
  sessions: () => request<Session[]>('/api/sessions'),
  session: (id: string, signal?: AbortSignal) => request<Session>(`/api/sessions/${id}`, { signal }),
  deleteSession: (id: string) => request<{ ok: boolean }>(`/api/sessions/${id}`, { method: 'DELETE' }),
  save: (data: SessionDraft) => request<Session>('/api/sessions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  }),
}
