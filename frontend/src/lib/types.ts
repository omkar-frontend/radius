export type Accent = 'peach' | 'sage' | 'lavender' | 'sky' | 'butter' | 'blush';
export type Mood = 'great' | 'good' | 'okay' | 'tired';

export type User = { id: string; email: string; createdAt: string };

export type Profile = {
  id: string;
  display_name: string;
  avatar_emoji: string;
  timezone: string;
  weekly_goal: number;
  /** Whether the account wants an evening nudge at all. */
  reminder_enabled: boolean;
  /** Hour of that nudge, 0-23, read in the profile's own timezone. */
  reminder_hour: number;
  created_at: string;
};

export type Gym = {
  id: string;
  name: string;
  address: string | null;
  latitude: number;
  longitude: number;
  radius_meters: number;
  accent: Accent;
  is_active: boolean;
  created_at: string;
};

export type NearbyGym = Pick<Gym, 'id' | 'name' | 'address' | 'latitude' | 'longitude' | 'radius_meters' | 'accent'> & {
  distance_meters: number;
  in_range: boolean;
  /** Whether this particular place already holds today's mark. */
  marked_today: boolean;
};

/**
 * One place already marked today.
 *
 * A day holds one of these per place, so two of them is a gym morning and a
 * badminton evening rather than a duplicate.
 */
export type TodayVisit = {
  id: string;
  gym_id: string;
  gym_name: string;
  accent: Accent;
  attendance_date: string;
  checked_in_at: string;
  distance_meters: number;
  mood: Mood | null;
  note: string | null;
};

/** One DAY of the month grid, with the visits it contains. */
export type CalendarDay = {
  attendance_date: string;
  visit_count: number;
  /** Distinct accents of that day's places - two of them means a split dot. */
  accents: Accent[];
  places: {
    gym_id: string;
    gym_name: string;
    accent: Accent;
    checked_in_at: string;
    mood: Mood | null;
    note: string | null;
  }[];
};

/**
 * One pinned place, with how much of the habit it is actually carrying.
 *
 * Every place appears, including ones that are resting and ones never visited
 * - a place missing from this list would read as a bug rather than a nudge -
 * so every count below can legitimately be 0 and every date can be null.
 */
/**
 * One lit-up day in a year heatmap.
 *
 * Deliberately lighter than `CalendarDay`: a year is up to 365 of these, so the
 * per-visit detail is traded for the two arrays a square actually needs to
 * draw itself and name itself. Days with nothing are absent, not zero-filled.
 */
export type YearDay = {
  attendance_date: string;
  visit_count: number;
  accents: Accent[];
  place_names: string[];
};

/**
 * When you actually go.
 *
 * Both series always arrive complete - 24 hours, 7 weekdays, zeroes included -
 * so a chart cannot silently change shape on a quiet week. Hours are read in
 * the profile's own timezone; in UTC an Indian 7am lifter is a 1:30am one.
 */
export type Rhythm = {
  total_visits: number;
  first_visit: string | null;
  last_visit: string | null;
  by_hour: { hour: number; visits: number }[];
  /** ISO weekday: 1 = Monday … 7 = Sunday. */
  by_weekday: { dow: number; visits: number }[];
  /** Null until there is anything at all to be typical about. */
  typical_hour: number | null;
  typical_weekday: number | null;
  earliest_hour: number | null;
  latest_hour: number | null;
};

/** Counts for all four moods, always -- a missing key would restack the bars. */
export type MoodCounts = Record<Mood, number>;

/**
 * One slice of the mood cut, by time of day or by place.
 *
 * `visits` and `recorded` are deliberately separate: mood is optional, so most
 * visits carry none, and a bar drawn from 3 moods out of 90 visits would be a
 * confident lie. The screen decides when there is enough to say something.
 */
export type MoodSlice = {
  visits: number;
  recorded: number;
  /** Mood average, 0 (tired) to 3 (great). Null until something is recorded. */
  score: number | null;
  by_mood: MoodCounts;
};

export type MoodBand = MoodSlice & {
  band: string;
  label: string;
  /** Half-open, in the profile's own timezone. `night` wraps midnight. */
  from_hour: number;
  to_hour: number;
};

export type MoodPlace = MoodSlice & {
  gym_id: string;
  name: string;
  accent: string;
};

/** As handed back by `GET /api/attendance/mood`. */
export type MoodStats = {
  visits: number;
  recorded: number;
  unrecorded: number;
  typical_mood: Mood | null;
  by_mood: { mood: Mood; visits: number }[];
  by_band: MoodBand[];
  by_place: MoodPlace[];
};

/** An unbroken run of days, or an unbroken absence. Dates are inclusive. */
export type Span = { days: number; from: string; to: string };

/** As handed back by `GET /api/attendance/gaps`. */
export type Gaps = {
  first_visit: string | null;
  last_visit: string | null;
  days_marked: number | null;
  /** First visit to today, inclusive -- the window the other numbers live in. */
  days_tracked: number | null;
  /** Days since the last mark. 0 on a day already marked. */
  current_gap: number | null;
  /** Closed absences of a week or more: times you stopped and started again. */
  comebacks: number;
  longest_run: Span | null;
  /** Only absences you came back from -- an open one is `current_gap`. */
  longest_gap: Span | null;
};

/** Everything the app holds about you, as handed back by `GET /api/export`. */
export type ExportBundle = {
  exported_at: string;
  account: { id: string; email: string | null };
  profile: Record<string, unknown> | null;
  gyms: Record<string, unknown>[];
  attendance: {
    id: string;
    attendance_date: string;
    checked_in_at: string;
    gym_id: string;
    gym_name: string | null;
    latitude: number | null;
    longitude: number | null;
    accuracy_meters: number | null;
    distance_meters: number | null;
    note: string | null;
    mood: Mood | null;
  }[];
  pauses: Record<string, unknown>[];
};

export type PlaceStats = {
  gym_id: string;
  name: string;
  accent: Accent;
  is_active: boolean;
  /** All-time. One visit per place per day, so this is also a day count. */
  visits: number;
  this_month: number;
  this_year: number;
  first_visit: string | null;
  last_visit: string | null;
  /** Days since `last_visit`, in the profile's timezone. Null if never. */
  days_since: number | null;
  /** The hour you usually turn up, 0–23, read in your own timezone. */
  typical_hour: number | null;
};

export type AttendanceRow = {
  id: string;
  attendance_date: string;
  checked_in_at: string;
  distance_meters: number;
  accuracy_meters: number | null;
  note: string | null;
  mood: Mood | null;
  gyms: { id: string; name: string; accent: Accent } | null;
};

/**
 * Days and visits are different numbers now, and the names say which is which:
 * a day you did the gym and badminton is 1 day and 2 visits. Streaks count
 * days - a busier Tuesday is a better Tuesday, not two days of streak.
 */
export type PauseReason = 'holiday' | 'injured' | 'ill' | 'other';

/**
 * A declared stretch of time off. Both ends inclusive.
 *
 * Weeks a pause covers are skipped by the streak rather than failed, and the
 * evening reminder stays quiet through them.
 */
export type Pause = {
  id: string;
  starts_on: string;
  ends_on: string;
  reason: PauseReason;
  note: string | null;
  created_at: string;
};

export type Stats = {
  /** Distinct dates with at least one visit. */
  total_days: number;
  /** Individual place-visits. >= total_days. */
  total_visits: number;
  /** Your goal, echoed back so the UI never has to guess. */
  weekly_goal: number;

  /**
   * Days shown up inside the current run. The run is measured in days but
   * judged in weeks: a week that meets `weekly_goal` passes, whatever shape
   * it was, so rest days cost nothing.
   */
  current_streak: number;
  /** Visits inside the current streak - >= current_streak. */
  current_streak_visits: number;
  /** Weeks the current run spans. 0 when the run is still empty. */
  current_streak_weeks: number;

  longest_streak: number;
  /** Visits inside the best-ever streak (that run's own, not today's). */
  longest_streak_visits: number;
  longest_streak_weeks: number;

  /** Days needed this week to keep the run alive (reduced while paused). */
  this_week_required: number;
  /** How many of those are still outstanding. 0 once the week is safe. */
  this_week_remaining: number;
  /** Today falls inside a declared break. */
  paused_today: boolean;
  /** Days this month. */
  this_month: number;
  /** Visits this month. */
  this_month_visits: number;
  /** Days this week. */
  this_week: number;
  last_visit: string | null;
  checked_in_today: boolean;
  /** How many places today already holds. */
  visits_today: number;
  /** Most places ever done in one day. */
  busiest_day_visits: number;
};

/**
 * `already_checked_in` means *this place* is done today, not the day - the
 * other places you have pinned are still open until you visit them.
 */
export type CheckInResult =
  | {
      status: 'checked_in';
      id: string; attendance_date: string; checked_in_at: string;
      gym_id: string; gym_name: string; accent: Accent;
      distance_meters: number; radius_meters: number;
      /** 1 for the first place of the day, 2 for the second. */
      visits_today: number;
      /** Active places still unmarked today, after this one. */
      places_remaining: number;
    }
  | {
      status: 'already_checked_in';
      attendance_date: string; id?: string; checked_in_at?: string;
      gym_id?: string; gym_name?: string; accent?: Accent;
      distance_meters?: number; visits_today?: number;
    }
  | {
      status: 'too_far';
      gym_id: string; gym_name: string; accent: Accent;
      distance_meters: number; radius_meters: number;
      /** True only when every place is already done - "all wrapped up". */
      marked_today: boolean;
    }
  | { status: 'no_gyms'; message: string };
