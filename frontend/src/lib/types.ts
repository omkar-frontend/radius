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

export type Stats = {
  total_days: number;
  current_streak: number;
  longest_streak: number;
  this_month: number;
  this_week: number;
  last_visit: string | null;
  checked_in_today: boolean;
};

export type CheckInResult =
  | { status: 'checked_in'; id: string; attendance_date: string; checked_in_at: string; gym_id: string; gym_name: string; distance_meters: number; radius_meters: number }
  | { status: 'already_checked_in'; attendance_date: string; checked_in_at?: string; gym_name?: string; distance_meters?: number }
  | { status: 'too_far'; gym_id: string; gym_name: string; distance_meters: number; radius_meters: number }
  | { status: 'no_gyms'; message: string };
