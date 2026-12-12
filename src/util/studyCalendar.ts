// Storage may contain both YYYY-M-D and YYYY-MM-DD. Normalize only for display
// and aggregation; do not change the keys of the persisted history.
export function normalizeDateKey(key: string): string {
	const [year, month, day] = key.split("-");
	if (!year || !month || !day) return key;
	return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export function dayKey(date: Date): string {
	return normalizeDateKey(`${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`);
}

export function dateFromKey(key: string): Date {
	const [year, month, day] = key.split("-").map(Number);
	return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

// Add calendar days rather than elapsed 24-hour periods across clock changes.
export function localDay(date: Date, offset = 0): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

export function mondayOfWeek(date: Date): Date {
	return localDay(date, -((date.getDay() + 6) % 7));
}
