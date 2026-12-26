-- Nothing is planned until the office sends staff: planning next week by itself is off unless somebody turns it on.
update public.auto_settings set active = false where key = 'next_week';
