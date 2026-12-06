/**
 * QR 스캔 히스토리 관리 유틸리티 (확장 가능한 버전)
 *
 * 설계 원칙:
 * 1. Storage Provider 패턴으로 다양한 저장소 지원
 * 2. 회원/비회원 모드 지원
 * 3. 동기화 전략 지원
 * 4. 오프라인 우선 접근법
 */

import { browser } from "$app/environment";
import {
	calculateClaimWindow,
	estimateDrawDateFromRound,
	isClaimExpired,
} from "./claim-window.js";
import {
	getLatestLottoRoundFromAPI,
	getLottoNumbersFromAPI,
} from "./lotto-common.js";
import { parseLottoQR } from "./lotto-parser.js";

const LOCAL_HISTORY_RETENTION_DAYS = 7;
const LOCAL_HISTORY_RETENTION_MS =
	LOCAL_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export type QRScanResultStatus =
	| "winner"
	| "loser"
	| "unreleased"
	| "unknown"
	| "expired";

// ===== 기본 타입 정의 =====

export interface QRScanHistoryItem {
	id: string;
	qrData: string;
	ticketHash: string;
	scannedAt: Date;
	round?: number;
	gamesCount?: number;
	resultStatus: QRScanResultStatus;
	lastCheckedAt?: Date;
	isWinner?: boolean;
	winningGrade?: string;
	claimStartAt?: Date;
	claimDeadlineAt?: Date;
	summary: string;
	// 확장 필드들
	userId?: string; // 회원 ID
	syncStatus?: "local" | "synced" | "pending" | "failed";
	lastSyncAt?: Date;
	metadata?: Record<string, unknown>; // 추가 메타데이터
}

export interface QRScanHistoryFilter {
	// null explicitly selects anonymous records; undefined is provider-wide.
	userId?: string | null;
	dateRange?: { start: Date; end: Date };
	isWinner?: boolean;
	resultStatus?: QRScanResultStatus;
	rounds?: number[];
	syncStatus?: QRScanHistoryItem["syncStatus"];
	limit?: number;
	offset?: number;
}

export interface QRScanHistoryStats {
	totalScans: number;
	todayScans: number;
	winningScans: number;
	pendingResults: number;
	uniqueRounds: number;
	lastScanAt?: Date;
}

type StoredWinningResult = {
	isWinner: boolean;
	grade: string;
	matchCount: number;
	bonusMatch: boolean;
};

function isValidResultStatus(value: unknown): value is QRScanResultStatus {
	return (
		value === "winner" ||
		value === "loser" ||
		value === "unreleased" ||
		value === "unknown" ||
		value === "expired"
	);
}

function isValidSyncStatus(
	value: unknown,
): value is QRScanHistoryItem["syncStatus"] {
	return (
		value === "local" ||
		value === "synced" ||
		value === "pending" ||
		value === "failed"
	);
}

function parseDate(value: unknown): Date | undefined {
	if (value instanceof Date && !Number.isNaN(value.getTime())) {
		return value;
	}

	if (typeof value === "string" || typeof value === "number") {
		const parsed = new Date(value);
		if (!Number.isNaN(parsed.getTime())) {
			return parsed;
		}
	}

	return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeRound(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isInteger(value) && value > 0) {
		return value;
	}

	if (typeof value === "string") {
		const parsed = Number.parseInt(value, 10);
		if (Number.isInteger(parsed) && parsed > 0) {
			return parsed;
		}
	}

	return undefined;
}

function normalizeGamesCount(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isInteger(value) && value > 0) {
		return value;
	}

	if (typeof value === "string") {
		const parsed = Number.parseInt(value, 10);
		if (Number.isInteger(parsed) && parsed > 0) {
			return parsed;
		}
	}

	return undefined;
}

function isExpiredScan(scannedAt: Date): boolean {
	return Date.now() - scannedAt.getTime() > LOCAL_HISTORY_RETENTION_MS;
}

function createTicketSignature(
	qrData: string,
	round?: number,
	gamesCount?: number,
): string {
	const parsedGames = parseLottoQR(qrData);

	if (parsedGames && parsedGames.length > 0) {
		const parsedRound = parsedGames[0]?.round ?? round ?? 0;
		const normalizedGames = parsedGames.map((game) =>
			[...game.numbers].sort((a, b) => a - b).join(","),
		);

		return `${parsedRound}|${normalizedGames.join(";")}`;
	}

	return `${round ?? 0}|${gamesCount ?? 0}|${qrData.trim()}`;
}

function hashText(text: string): string {
	let hash = 0;
	for (let i = 0; i < text.length; i++) {
		const char = text.charCodeAt(i);
		hash = (hash << 5) - hash + char;
		hash &= hash;
	}
	return Math.abs(hash).toString(36);
}

export function generateTicketHash(
	qrData: string,
	round?: number,
	gamesCount?: number,
): string {
	return hashText(createTicketSignature(qrData, round, gamesCount));
}

export function deriveScanResultStatus(options: {
	resultStatus?: QRScanResultStatus;
	isWinner?: boolean;
	isUnreleased?: boolean;
	isExpired?: boolean;
	summary?: string;
}): QRScanResultStatus {
	if (isValidResultStatus(options.resultStatus)) {
		return options.resultStatus;
	}

	if (options.isExpired || options.summary?.includes("수령 기간 지남")) {
		return "expired";
	}

	if (options.isUnreleased || options.summary?.includes("미발표")) {
		return "unreleased";
	}

	if (options.isWinner) {
		return "winner";
	}

	if (options.isWinner === false) {
		return "loser";
	}

	return "unknown";
}

function checkLottoWinning(
	userNumbers: number[],
	winningNumbers: number[],
	bonusNumber: number,
): StoredWinningResult {
	const matchCount = userNumbers.filter((num) =>
		winningNumbers.includes(num),
	).length;
	const bonusMatch = userNumbers.includes(bonusNumber);

	if (matchCount === 6) {
		return {
			isWinner: true,
			grade: "1등",
			matchCount,
			bonusMatch,
		};
	}

	if (matchCount === 5 && bonusMatch) {
		return {
			isWinner: true,
			grade: "2등",
			matchCount,
			bonusMatch,
		};
	}

	if (matchCount === 5) {
		return {
			isWinner: true,
			grade: "3등",
			matchCount,
			bonusMatch,
		};
	}

	if (matchCount === 4) {
		return {
			isWinner: true,
			grade: "4등",
			matchCount,
			bonusMatch,
		};
	}

	if (matchCount === 3) {
		return {
			isWinner: true,
			grade: "5등",
			matchCount,
			bonusMatch,
		};
	}

	return {
		isWinner: false,
		grade: "",
		matchCount,
		bonusMatch,
	};
}

function getHighestWinningGrade(
	winningResults: StoredWinningResult[],
): string | undefined {
	const winners = winningResults.filter((result) => result.isWinner);
	if (winners.length === 0) {
		return undefined;
	}

	const gradeOrder: Record<string, number> = {
		"1등": 1,
		"2등": 2,
		"3등": 3,
		"4등": 4,
		"5등": 5,
	};

	return winners.reduce((highest, current) => {
		if (!highest) {
			return current.grade;
		}

		return gradeOrder[current.grade] < gradeOrder[highest]
			? current.grade
			: highest;
	}, "" as string);
}

// ===== Storage Provider 인터페이스 =====

export interface QRScanStorageProvider {
	name: string;
	isAvailable(): boolean;

	// 기본 CRUD 작업
	getItems(filter?: QRScanHistoryFilter): Promise<QRScanHistoryItem[]>;
	addItem(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt"> &
			Partial<Pick<QRScanHistoryItem, "id" | "scannedAt">>,
	): Promise<QRScanHistoryItem>;
	updateItem(id: string, updates: Partial<QRScanHistoryItem>): Promise<boolean>;
	removeItem(id: string): Promise<boolean>;
	clearAll(userId?: string | null): Promise<boolean>;

	// 중복 확인
	isDuplicate(qrData: string, userId?: string | null): Promise<boolean>;

	// 통계
	getStats(userId?: string | null): Promise<QRScanHistoryStats>;

	// 동기화 관련 (선택적)
	markForSync?(id: string): Promise<boolean>;
	getPendingSync?(userId?: string): Promise<QRScanHistoryItem[]>;
}

// ===== 동기화 전략 인터페이스 =====

export interface QRScanSyncStrategy {
	name: string;
	canSync(): boolean;

	// 로컬 → 원격 동기화
	uploadPending(
		items: QRScanHistoryItem[],
	): Promise<{ success: string[]; failed: string[] }>;

	// 원격 → 로컬 동기화
	downloadRemote(
		userId: string,
		lastSyncAt?: Date,
	): Promise<QRScanHistoryItem[]>;

	// 충돌 해결
	resolveConflicts?(
		local: QRScanHistoryItem[],
		remote: QRScanHistoryItem[],
	): Promise<QRScanHistoryItem[]>;
}

// ===== 통합 매니저 인터페이스 =====

export interface QRScanHistoryManager {
	// 기본 히스토리 관리
	addScan(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt">,
	): Promise<QRScanHistoryItem>;
	upsertScan(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt">,
	): Promise<QRScanHistoryItem>;
	isDuplicate(qrData: string): Promise<boolean>;
	getHistory(filter?: QRScanHistoryFilter): Promise<QRScanHistoryItem[]>;
	getRecentScans(count?: number): Promise<QRScanHistoryItem[]>;
	clearHistory(): Promise<boolean>;
	removeScan(id: string): Promise<boolean>;
	getScanById(id: string): Promise<QRScanHistoryItem | null>;
	getStats(): Promise<QRScanHistoryStats>;
	getTotalScansToday(): Promise<number>;
	refreshPendingResults(latestRoundHint?: number): Promise<{
		checked: number;
		updated: number;
		latestRound: number;
	}>;

	// 회원 관리
	setUserId(userId: string | null): void;
	getUserId(): string | null;

	// 동기화 관리
	sync(): Promise<{ success: boolean; error?: string }>;
	setSyncStrategy(strategy: QRScanSyncStrategy | null): void;

	// 스토리지 제공자 관리
	addStorageProvider(provider: QRScanStorageProvider): void;
	setPreferredProvider(name: string): void;
	getAvailableProviders(): string[];
}

// ===== LocalStorage Provider 구현 =====

export class LocalStorageProvider implements QRScanStorageProvider {
	name = "localStorage";
	private storageKey = "qr-scan-history";
	private maxItems = 100;

	isAvailable(): boolean {
		return browser && typeof localStorage !== "undefined";
	}

	private normalizeItem(item: unknown): QRScanHistoryItem | null {
		if (
			!isRecord(item) ||
			typeof item.qrData !== "string" ||
			!item.qrData.trim()
		) {
			return null;
		}

		const scannedAt = parseDate(item.scannedAt) ?? new Date();
		const round = normalizeRound(item.round);
		const gamesCount = normalizeGamesCount(item.gamesCount);
		const claimStartAt = parseDate(item.claimStartAt);
		const claimDeadlineAt = parseDate(item.claimDeadlineAt);
		const resultStatus = deriveScanResultStatus({
			resultStatus: isValidResultStatus(item.resultStatus)
				? item.resultStatus
				: undefined,
			isWinner: typeof item.isWinner === "boolean" ? item.isWinner : undefined,
			isUnreleased: false,
			isExpired: isClaimExpired(claimDeadlineAt),
			summary: typeof item.summary === "string" ? item.summary : undefined,
		});

		const winningGrade =
			typeof item.winningGrade === "string" && item.winningGrade.length > 0
				? item.winningGrade
				: undefined;

		return {
			id:
				typeof item.id === "string" && item.id.length > 0
					? item.id
					: this.generateId(),
			qrData: item.qrData,
			ticketHash:
				typeof item.ticketHash === "string" && item.ticketHash.length > 0
					? item.ticketHash
					: this.generateTicketHash(item.qrData, round, gamesCount),
			scannedAt,
			round,
			gamesCount,
			resultStatus,
			lastCheckedAt:
				parseDate(item.lastCheckedAt) ??
				(resultStatus === "unknown" ? undefined : scannedAt),
			isWinner: resultStatus === "winner",
			winningGrade,
			claimStartAt,
			claimDeadlineAt,
			summary:
				typeof item.summary === "string" && item.summary.length > 0
					? resultStatus === "expired"
						? generateScanSummary({
								round,
								gamesCount,
								resultStatus,
							})
						: item.summary
					: generateScanSummary({
							round,
							gamesCount,
							resultStatus,
							winningGrade,
						}),
			userId:
				typeof item.userId === "string" && item.userId.length > 0
					? item.userId
					: undefined,
			syncStatus: isValidSyncStatus(item.syncStatus)
				? item.syncStatus
				: "local",
			lastSyncAt: parseDate(item.lastSyncAt),
			metadata: isRecord(item.metadata) ? item.metadata : undefined,
		};
	}

	private async loadFromStorage(): Promise<QRScanHistoryItem[]> {
		if (!this.isAvailable()) return [];

		try {
			const stored = localStorage.getItem(this.storageKey);
			if (!stored) return [];

			const parsed = JSON.parse(stored);
			const items = Array.isArray(parsed)
				? parsed
						.map((item) => this.normalizeItem(item))
						.filter((item): item is QRScanHistoryItem => item !== null)
				: [];
			const activeItems = items
				.filter((item) => !isExpiredScan(item.scannedAt))
				.sort(
					(a: QRScanHistoryItem, b: QRScanHistoryItem) =>
						b.scannedAt.getTime() - a.scannedAt.getTime(),
				)
				.slice(0, this.maxItems);

			const normalizedSerialized = JSON.stringify(activeItems);
			if (normalizedSerialized !== stored) {
				localStorage.setItem(this.storageKey, normalizedSerialized);
			}

			return activeItems;
		} catch (error) {
			console.error("LocalStorage 로드 실패:", error);
			return [];
		}
	}

	private async saveToStorage(items: QRScanHistoryItem[]): Promise<void> {
		if (!this.isAvailable()) return;

		try {
			const limitedItems = items.slice(0, this.maxItems);
			localStorage.setItem(this.storageKey, JSON.stringify(limitedItems));
		} catch (error) {
			console.error("LocalStorage 저장 실패:", error);
		}
	}

	async getItems(filter?: QRScanHistoryFilter): Promise<QRScanHistoryItem[]> {
		const items = await this.loadFromStorage();

		if (!filter) return items;

		let filtered = items;

		if (filter.userId !== undefined) {
			filtered = filtered.filter(
				(item) => (item.userId ?? null) === filter.userId,
			);
		}

		const { dateRange } = filter;
		if (dateRange) {
			filtered = filtered.filter(
				(item) =>
					item.scannedAt >= dateRange.start && item.scannedAt <= dateRange.end,
			);
		}

		if (filter.isWinner !== undefined) {
			filtered = filtered.filter((item) => item.isWinner === filter.isWinner);
		}

		if (filter.resultStatus) {
			filtered = filtered.filter(
				(item) => item.resultStatus === filter.resultStatus,
			);
		}

		const { rounds } = filter;
		if (rounds) {
			filtered = filtered.filter(
				(item) => item.round !== undefined && rounds.includes(item.round),
			);
		}

		if (filter.syncStatus) {
			filtered = filtered.filter(
				(item) => item.syncStatus === filter.syncStatus,
			);
		}

		if (filter.offset) {
			filtered = filtered.slice(filter.offset);
		}

		if (filter.limit) {
			filtered = filtered.slice(0, filter.limit);
		}

		return filtered;
	}

	async addItem(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt"> &
			Partial<Pick<QRScanHistoryItem, "id" | "scannedAt">>,
	): Promise<QRScanHistoryItem> {
		const items = await this.loadFromStorage();

		const newItem = this.normalizeItem({
			...item,
			id: item.id ?? this.generateId(),
			scannedAt: item.scannedAt ?? new Date(),
			syncStatus: item.syncStatus ?? "local",
		});

		if (!newItem) {
			throw new Error("유효하지 않은 스캔 기록입니다");
		}

		items.unshift(newItem);
		await this.saveToStorage(items);

		return newItem;
	}

	async updateItem(
		id: string,
		updates: Partial<QRScanHistoryItem>,
	): Promise<boolean> {
		const items = await this.loadFromStorage();
		const index = items.findIndex((item) => item.id === id);

		if (index === -1) return false;

		items[index] = { ...items[index], ...updates };
		await this.saveToStorage(items);

		return true;
	}

	async removeItem(id: string): Promise<boolean> {
		const items = await this.loadFromStorage();
		const filtered = items.filter((item) => item.id !== id);

		if (filtered.length === items.length) return false;

		await this.saveToStorage(filtered);
		return true;
	}

	async clearAll(userId?: string | null): Promise<boolean> {
		if (userId !== undefined) {
			const items = await this.loadFromStorage();
			const filtered = items.filter((item) => (item.userId ?? null) !== userId);
			await this.saveToStorage(filtered);
		} else {
			if (this.isAvailable()) {
				localStorage.removeItem(this.storageKey);
			}
		}
		return true;
	}

	async isDuplicate(qrData: string, userId?: string | null): Promise<boolean> {
		const items = await this.loadFromStorage();
		const ticketHash = this.generateTicketHash(qrData);

		return items.some((item) => {
			const matchesUser =
				userId === undefined || (item.userId ?? null) === userId;
			return item.ticketHash === ticketHash && matchesUser;
		});
	}

	async getStats(userId?: string | null): Promise<QRScanHistoryStats> {
		const items = await this.getItems(
			userId !== undefined ? { userId } : undefined,
		);
		const today = new Date();
		today.setHours(0, 0, 0, 0);

		const todayItems = items.filter((item) => item.scannedAt >= today);
		const winningItems = items.filter((item) => item.resultStatus === "winner");
		const pendingItems = items.filter(
			(item) =>
				item.resultStatus === "unreleased" || item.resultStatus === "unknown",
		);
		const uniqueRounds = new Set(
			items
				.map((item) => item.round)
				.filter((round): round is number => round !== undefined),
		).size;

		return {
			totalScans: items.length,
			todayScans: todayItems.length,
			winningScans: winningItems.length,
			pendingResults: pendingItems.length,
			uniqueRounds,
			lastScanAt: items.length > 0 ? items[0].scannedAt : undefined,
		};
	}

	async markForSync(id: string): Promise<boolean> {
		return this.updateItem(id, { syncStatus: "pending" });
	}

	async getPendingSync(userId?: string): Promise<QRScanHistoryItem[]> {
		const pendingItems = await this.getItems({
			syncStatus: "pending",
			userId,
		});
		const failedItems = await this.getItems({
			syncStatus: "failed",
			userId,
		});

		return [...pendingItems, ...failedItems].sort(
			(a, b) => a.scannedAt.getTime() - b.scannedAt.getTime(),
		);
	}

	private generateId(): string {
		return `qr-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
	}

	private generateTicketHash(
		qrData: string,
		round?: number,
		gamesCount?: number,
	): string {
		return generateTicketHash(qrData, round, gamesCount);
	}
}

// ===== API/Database Provider (미래 구현용 스켈레톤) =====

export class ApiStorageProvider implements QRScanStorageProvider {
	name = "api";

	constructor(
		private apiEndpoint: string,
		private authToken?: string,
	) {}

	isAvailable(): boolean {
		return browser && !!this.authToken;
	}

	async getItems(filter?: QRScanHistoryFilter): Promise<QRScanHistoryItem[]> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async addItem(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt"> &
			Partial<Pick<QRScanHistoryItem, "id" | "scannedAt">>,
	): Promise<QRScanHistoryItem> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async updateItem(
		id: string,
		updates: Partial<QRScanHistoryItem>,
	): Promise<boolean> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async removeItem(id: string): Promise<boolean> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async clearAll(userId?: string | null): Promise<boolean> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async isDuplicate(qrData: string, userId?: string | null): Promise<boolean> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}

	async getStats(userId?: string | null): Promise<QRScanHistoryStats> {
		// TODO: API 호출 구현
		throw new Error("API Provider 구현 예정");
	}
}

// ===== 통합 매니저 구현 =====

export class QRScanHistoryManagerImpl implements QRScanHistoryManager {
	private providers: Map<string, QRScanStorageProvider> = new Map();
	private preferredProvider = "localStorage";
	private currentUserId: string | null = null;
	private identityRevision = 0;
	private syncStrategy?: QRScanSyncStrategy;

	constructor() {
		// 기본 LocalStorage 프로바이더 추가
		this.addStorageProvider(new LocalStorageProvider());
	}

	// === Storage Provider 관리 ===

	addStorageProvider(provider: QRScanStorageProvider): void {
		this.providers.set(provider.name, provider);
	}

	setPreferredProvider(name: string): void {
		if (this.providers.has(name)) {
			this.preferredProvider = name;
		}
	}

	getAvailableProviders(): string[] {
		return Array.from(this.providers.keys()).filter((name) =>
			this.providers.get(name)?.isAvailable(),
		);
	}

	private getCurrentProvider(): QRScanStorageProvider {
		const provider = this.providers.get(this.preferredProvider);
		if (provider?.isAvailable()) {
			return provider;
		}

		// 폴백: 사용 가능한 첫 번째 프로바이더
		for (const [, p] of this.providers) {
			if (p.isAvailable()) {
				return p;
			}
		}

		throw new Error("사용 가능한 스토리지 프로바이더가 없습니다");
	}

	// === 사용자 관리 ===

	setUserId(userId: string | null): void {
		if (this.currentUserId !== userId) this.identityRevision++;
		this.currentUserId = userId;
	}

	getUserId(): string | null {
		return this.currentUserId;
	}

	// === 기본 히스토리 관리 ===

	async addScan(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt">,
	): Promise<QRScanHistoryItem> {
		const provider = this.getCurrentProvider();
		const userId = this.currentUserId;
		const revision = this.identityRevision;
		if (item.userId !== undefined && item.userId !== userId)
			throw new Error("계정이 변경되어 기록을 저장하지 않았습니다.");

		// 중복 검사 (URL/QR 데이터 기준)
		const isDupe = await provider.isDuplicate(item.qrData, userId);
		if (revision !== this.identityRevision)
			throw new Error("계정이 변경되어 기록을 저장하지 않았습니다.");
		if (isDupe) {
			throw new Error("이미 스캔한 QR 코드입니다");
		}

		const itemWithUser = {
			...item,
			userId: userId ?? undefined,
		};

		const result = await provider.addItem(itemWithUser);

		// 회원이고 동기화 전략이 있으면 동기화 마킹
		if (
			userId &&
			revision === this.identityRevision &&
			this.syncStrategy &&
			provider.markForSync
		) {
			await provider.markForSync(result.id);
		}

		return result;
	}

	async upsertScan(
		item: Omit<QRScanHistoryItem, "id" | "scannedAt">,
	): Promise<QRScanHistoryItem> {
		const provider = this.getCurrentProvider();
		const userId = this.currentUserId ?? undefined;
		const revision = this.identityRevision;
		if (item.userId !== undefined && item.userId !== userId)
			throw new Error("계정이 변경되어 기록을 저장하지 않았습니다.");
		const existingItems = await provider.getItems({
			userId: this.currentUserId,
		});
		if (revision !== this.identityRevision)
			throw new Error("계정이 변경되어 기록을 저장하지 않았습니다.");
		const existingItem = existingItems.find(
			(existing) =>
				(existing.ticketHash === item.ticketHash ||
					existing.qrData === item.qrData) &&
				existing.userId === userId,
		);

		if (!existingItem) {
			return this.addScan(item);
		}

		const scannedAt = new Date();
		const updatedItem: QRScanHistoryItem = {
			...existingItem,
			...item,
			userId,
			scannedAt,
		};

		await provider.updateItem(existingItem.id, updatedItem);

		if (
			userId &&
			revision === this.identityRevision &&
			this.syncStrategy &&
			provider.markForSync
		) {
			await provider.markForSync(existingItem.id);
		}

		return updatedItem;
	}

	async isDuplicate(qrData: string): Promise<boolean> {
		const provider = this.getCurrentProvider();
		return provider.isDuplicate(qrData, this.currentUserId);
	}

	async getHistory(filter?: QRScanHistoryFilter): Promise<QRScanHistoryItem[]> {
		const provider = this.getCurrentProvider();
		const revision = this.identityRevision;
		const items = await provider.getItems({
			...filter,
			userId: this.currentUserId,
		});
		return revision === this.identityRevision ? items : [];
	}

	async getRecentScans(count = 10): Promise<QRScanHistoryItem[]> {
		return this.getHistory({ limit: count });
	}

	async clearHistory(): Promise<boolean> {
		const provider = this.getCurrentProvider();
		return provider.clearAll(this.currentUserId);
	}

	async removeScan(id: string): Promise<boolean> {
		const provider = this.getCurrentProvider();
		const revision = this.identityRevision;
		const item = await this.getScanById(id);
		if (!item || revision !== this.identityRevision) return false;
		return provider.removeItem(id);
	}

	async getScanById(id: string): Promise<QRScanHistoryItem | null> {
		const items = await this.getHistory();
		return items.find((item) => item.id === id) || null;
	}

	async getStats(): Promise<QRScanHistoryStats> {
		const provider = this.getCurrentProvider();
		const revision = this.identityRevision;
		const stats = await provider.getStats(this.currentUserId);
		return revision === this.identityRevision
			? stats
			: {
					totalScans: 0,
					todayScans: 0,
					winningScans: 0,
					pendingResults: 0,
					uniqueRounds: 0,
				};
	}

	async getTotalScansToday(): Promise<number> {
		const stats = await this.getStats();
		return stats.todayScans;
	}

	async refreshPendingResults(latestRoundHint?: number): Promise<{
		checked: number;
		updated: number;
		latestRound: number;
	}> {
		const provider = this.getCurrentProvider();
		const revision = this.identityRevision;
		const userId = this.currentUserId;
		const items = await this.getHistory();
		const latestRoundInfo = latestRoundHint
			? { drwNo: latestRoundHint }
			: await getLatestLottoRoundFromAPI();
		const latestRound = latestRoundInfo?.drwNo ?? 0;

		if (latestRound <= 0 || revision !== this.identityRevision) {
			return { checked: 0, updated: 0, latestRound: 0 };
		}

		const candidates = items.filter(
			(item) =>
				(item.resultStatus === "unreleased" ||
					item.resultStatus === "unknown") &&
				typeof item.round === "number" &&
				item.round > 0 &&
				item.round <= latestRound,
		);

		let updated = 0;

		for (const item of candidates) {
			if (revision !== this.identityRevision) break;
			const parsedGames = parseLottoQR(item.qrData);
			if (!parsedGames || parsedGames.length === 0 || !item.round) {
				continue;
			}

			const winningData = await getLottoNumbersFromAPI(item.round);
			if (revision !== this.identityRevision) break;
			if (
				!winningData ||
				(winningData.drwtNo1 === 0 &&
					winningData.drwtNo2 === 0 &&
					winningData.drwtNo3 === 0)
			) {
				continue;
			}

			const claimWindow = calculateClaimWindow(
				winningData.drwNoDate || estimateDrawDateFromRound(item.round),
			);
			const isExpired = isClaimExpired(claimWindow.claimDeadlineAt);
			let nextResultStatus: QRScanResultStatus;
			let winningGrade: string | undefined;
			let isWinner = false;

			if (isExpired) {
				nextResultStatus = "expired";
			} else {
				const winningNumbers = [
					winningData.drwtNo1,
					winningData.drwtNo2,
					winningData.drwtNo3,
					winningData.drwtNo4,
					winningData.drwtNo5,
					winningData.drwtNo6,
				];
				const winningResults = parsedGames.map((game) =>
					checkLottoWinning(game.numbers, winningNumbers, winningData.bnusNo),
				);
				isWinner = winningResults.some((result) => result.isWinner);
				winningGrade = getHighestWinningGrade(winningResults);
				nextResultStatus = deriveScanResultStatus({
					isWinner,
					isExpired,
				});
			}

			const nextSummary = generateScanSummary({
				round: item.round,
				gamesCount: item.gamesCount,
				resultStatus: nextResultStatus,
				isWinner,
				winningGrade,
				isExpired,
			});

			const hasChanged =
				item.resultStatus !== nextResultStatus ||
				(item.winningGrade ?? "") !== (winningGrade ?? "") ||
				item.summary !== nextSummary ||
				item.lastCheckedAt === undefined ||
				item.lastCheckedAt === null ||
				item.isWinner !== isWinner;

			if (!hasChanged) {
				continue;
			}

			await provider.updateItem(item.id, {
				resultStatus: nextResultStatus,
				isWinner,
				winningGrade,
				lastCheckedAt: new Date(),
				claimStartAt: new Date(claimWindow.claimStartAt),
				claimDeadlineAt: new Date(claimWindow.claimDeadlineAt),
				summary: nextSummary,
				syncStatus: userId ? "pending" : item.syncStatus,
			});

			if (
				userId &&
				revision === this.identityRevision &&
				provider.markForSync
			) {
				await provider.markForSync(item.id);
			}

			updated += 1;
		}

		return {
			checked: candidates.length,
			updated,
			latestRound,
		};
	}

	// === 동기화 관리 ===

	setSyncStrategy(strategy: QRScanSyncStrategy | null): void {
		if (this.syncStrategy !== (strategy ?? undefined)) this.identityRevision++;
		this.syncStrategy = strategy ?? undefined;
	}

	async sync(): Promise<{ success: boolean; error?: string }> {
		const userId = this.currentUserId;
		const strategy = this.syncStrategy;
		const revision = this.identityRevision;
		const isCurrent = () =>
			revision === this.identityRevision &&
			userId === this.currentUserId &&
			strategy === this.syncStrategy;
		const stale = () => ({
			success: false,
			error: "계정이 변경되어 동기화를 중단했습니다.",
		});
		if (!strategy || !userId || !strategy.canSync())
			return { success: false, error: "로그인이 필요합니다." };
		try {
			const provider = this.getCurrentProvider();
			if (provider.getPendingSync) {
				const pendingItems = await provider.getPendingSync(userId);
				if (!isCurrent()) return stale();
				const ownedItems = pendingItems.filter(
					(item) => item.userId === userId,
				);
				if (ownedItems.length > 0) {
					const uploadResult = await strategy.uploadPending(ownedItems);
					if (!isCurrent()) return stale();
					for (const id of uploadResult.success) {
						if (!isCurrent()) return stale();
						await provider.updateItem(id, {
							syncStatus: "synced",
							lastSyncAt: new Date(),
						});
					}
					for (const id of uploadResult.failed) {
						if (!isCurrent()) return stale();
						await provider.updateItem(id, { syncStatus: "failed" });
					}
				}
			}
			const stats = await provider.getStats(userId);
			if (!isCurrent()) return stale();
			const remoteItems = await strategy.downloadRemote(
				userId,
				stats.lastScanAt,
			);
			if (!isCurrent()) return stale();
			const existingItems = await provider.getItems({ userId });
			if (!isCurrent()) return stale();
			const existingByTicketHash = new Map(
				existingItems.map((item) => [item.ticketHash, item]),
			);
			for (const remoteItem of remoteItems) {
				if (!isCurrent()) return stale();
				if (remoteItem.userId && remoteItem.userId !== userId) continue;
				const syncedItem = {
					...remoteItem,
					userId,
					syncStatus: "synced",
					lastSyncAt: new Date(),
				} satisfies QRScanHistoryItem;
				const existing = existingByTicketHash.get(remoteItem.ticketHash);
				// A local record that did not upload keeps its newer data and stays
				// queued for the next sync instead of taking the remote copy.
				if (
					existing &&
					(existing.syncStatus === "pending" ||
						existing.syncStatus === "failed")
				)
					continue;
				if (existing)
					await provider.updateItem(existing.id, {
						...syncedItem,
						id: existing.id,
					});
				else await provider.addItem(syncedItem);
			}
			return isCurrent() ? { success: true } : stale();
		} catch (error) {
			if (!isCurrent()) return stale();
			return {
				success: false,
				error:
					error instanceof Error
						? error.message
						: "기록을 동기화하지 못했습니다.",
			};
		}
	}
}

// ===== 유틸리티 함수들 =====

export function generateScanSummary(options: {
	round?: number;
	gamesCount?: number;
	resultStatus?: QRScanResultStatus;
	isWinner?: boolean;
	winningGrade?: string;
	isUnreleased?: boolean;
	isExpired?: boolean;
}): string {
	const {
		round,
		gamesCount,
		resultStatus,
		isWinner,
		winningGrade,
		isUnreleased,
		isExpired,
	} = options;
	const normalizedStatus = deriveScanResultStatus({
		resultStatus,
		isWinner,
		isUnreleased,
		isExpired,
	});
	const roundLabel =
		round && gamesCount
			? `${round}회차 ${gamesCount}게임`
			: `QR 스캔 완료 (${gamesCount || 0}게임)`;

	if (normalizedStatus === "unreleased") {
		return `${roundLabel} (미발표)`;
	}

	if (normalizedStatus === "winner" && winningGrade) {
		return `${roundLabel} (${winningGrade} 당첨!)`;
	}

	if (normalizedStatus === "unknown") {
		return `${roundLabel} (확인 필요)`;
	}

	if (normalizedStatus === "expired") {
		return `${roundLabel} (수령 기간 지남)`;
	}

	if (round && gamesCount) {
		return `${roundLabel} (당첨없음)`;
	}

	return roundLabel;
}

export function getRelativeTimeString(date: Date): string {
	const now = new Date();
	const diffMs = now.getTime() - date.getTime();
	const diffSeconds = Math.floor(diffMs / 1000);
	const diffMinutes = Math.floor(diffSeconds / 60);
	const diffHours = Math.floor(diffMinutes / 60);
	const diffDays = Math.floor(diffHours / 24);

	if (diffSeconds < 60) {
		return "방금";
	}
	if (diffMinutes < 60) {
		return `${diffMinutes}분 전`;
	}
	if (diffHours < 24) {
		return `${diffHours}시간 전`;
	}
	if (diffDays < 7) {
		return `${diffDays}일 전`;
	}

	return date.toLocaleDateString("ko-KR", {
		month: "short",
		day: "numeric",
	});
}

// ===== 전역 인스턴스 (기존 호환성 유지) =====

export const qrScanHistory = new QRScanHistoryManagerImpl();
