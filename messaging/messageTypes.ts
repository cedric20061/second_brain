// messaging/messageTypes.ts
import type { ExtractedPage, SearchResult } from '../core/types';
import type { DashboardStats } from '../storage/statsRepository';
import type { RecentPage } from '../storage/pagesRepository';
import type { CreateCardInput, RememberCard } from '../storage/cardsRepository';
import type { SyncStatus } from '../storage/supabaseSync';
import type { ReviewRating } from '../core/remember/sm2';
import type { ReminderSettings } from '../core/remember/scheduler';
import type { SerializedGraph } from '../core/graph/buildGraph';

export type ExtensionMessage =
  | { type: 'CAPTURE_PAGE';       payload: ExtractedPage; force?: boolean }
  | { type: 'FIND_SUGGESTIONS';   payload: { url: string; title: string; text: string } }
  | { type: 'MANUAL_CAPTURE_TAB'; payload?: { tabId?: number } }
  | { type: 'CHECK_PAGE_STATUS';  payload: { url: string } }
  | { type: 'SEARCH';             payload: { query: string; limit?: number } }
  | { type: 'BUILD_GRAPH';        payload?: { limit?: number } }
  | { type: 'GET_STATS' }
  | { type: 'GET_RECENT';         payload: { limit: number; offset: number } }
  | { type: 'DELETE_PAGE';        payload: { id: number } }
  | { type: 'TOUCH_PAGE';         payload: { id: number } }
  | { type: 'TOGGLE_PIN';         payload: { id: number } }
  | { type: 'PURGE_OLD_PAGES';    payload?: { retentionDays?: number } }
  | { type: 'CREATE_CARD';        payload: CreateCardInput }
  | { type: 'GET_CARDS';            payload?: { filter?: 'all' | 'due' } }
  | { type: 'GET_DUE_CARD';         payload?: { excludeId?: number | null; fallbackAny?: boolean } }
  | { type: 'UPDATE_CARD';          payload: { id: number; content: string; note?: string | null } }
  | { type: 'REVIEW_CARD';          payload: { id: number; rating: ReviewRating } }
  | { type: 'DELETE_CARD';          payload: { id: number } }
  | { type: 'GET_REMINDER_STATUS' }
  | { type: 'TRIGGER_TEST_REMINDER' }
  | { type: 'GET_SYNC_STATUS' }
  | { type: 'AUTH_SIGN_IN';         payload: { email: string; password: string } }
  | { type: 'AUTH_SIGN_UP';         payload: { email: string; password: string } }
  | { type: 'AUTH_SIGN_OUT' }
  | { type: 'SYNC_CARDS' }
  | { type: 'GET_REMINDER_SETTINGS_INTERNAL' };

export type OffscreenMessage = ExtensionMessage & { target: 'offscreen' };

// Message background → content script (push / requête)
export type TabMessage =
  | { type: 'SHOW_SUGGESTIONS'; results: SearchResult[] }
  | { type: 'FORCE_CAPTURE' }
  | { type: 'SHOW_TOAST'; message: string; variant?: 'success' | 'info' | 'error' };

export type ForceCaptureResponse =
  | { ok: true; page: ExtractedPage }
  | { ok: false; reason: string };

export type ExtensionResponse =
  | { type: 'SEARCH_RESULTS';   results: SearchResult[] }
  | { type: 'SUGGESTIONS_DATA'; results: SearchResult[] }
  | { type: 'GRAPH_DATA';       graph: SerializedGraph | null }
  | { type: 'STATS_DATA';     stats: DashboardStats }
  | { type: 'RECENT_DATA';    pages: RecentPage[] }
  | { type: 'CAPTURE_OK';     title: string; summary?: string | null; suggestions?: SearchResult[]; skippedEmbedding?: boolean }
  | { type: 'PAGE_STATUS';    captured: boolean; domain: string | null; blacklisted: boolean; summary?: string | null }
  | { type: 'PIN_UPDATED';    id: number; pinned: boolean }
  | { type: 'PURGE_OK';       deletedCount: number }
  | { type: 'TOUCH_OK' }
  | { type: 'DELETE_OK' }
  | { type: 'CARD_DATA';        card: RememberCard }
  | { type: 'CARDS_DATA';       cards: RememberCard[]; dueCount: number }
  | { type: 'DUE_CARD_DATA';    card: RememberCard | null; dueCount: number }
  | { type: 'CARD_DELETED' }
  | { type: 'REMINDER_STATUS';  sentToday: number; maxPerDay: number; nextScheduledAt: number | null }
  | { type: 'REMINDER_TEST_OK';       message: string }
  | { type: 'REMINDER_SETTINGS_DATA'; reminders: ReminderSettings }
  | { type: 'SYNC_STATUS_DATA';       status: SyncStatus; notice?: string }
  | { type: 'ERROR';                  message: string };

export function sendMessage(message: ExtensionMessage): Promise<ExtensionResponse> {
  return browser.runtime.sendMessage(message);
}