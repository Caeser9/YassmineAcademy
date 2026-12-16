/** Student names for display. */
export const studentName = `COALESCE(users.display_name, NULLIF(btrim(concat_ws(' ', users.first_name, users.last_name)), ''), users.email)`;

/** The weekly times when the student is free, as JSON. */
export const availabilitySql = `COALESCE((SELECT json_agg(json_build_object('weekday', weekday, 'startsAt', to_char(starts_at, 'HH24:MI'), 'endsAt', to_char(ends_at, 'HH24:MI'))
  ORDER BY weekday, starts_at) FROM student_availability WHERE student_availability.student_id = users.id), '[]'::json)`;
