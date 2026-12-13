const MIN_WEEK = 1;
const MAX_WEEK = 18;

const parseWeek = (value: unknown): number | undefined => {
  const rawValue = Array.isArray(value) ? value[0] : value;
  const parsed = Number(rawValue);
  return Number.isInteger(parsed) && parsed >= MIN_WEEK && parsed <= MAX_WEEK
    ? parsed
    : undefined;
};

export const useSelectedWeek = () => {
  const route = useRoute();
  const router = useRouter();
  const week = useState<number | undefined>('selected-week', () => undefined);
  const queryWeek = parseWeek(route.query.week);

  if (queryWeek !== undefined) week.value = queryWeek;

  const syncQuery = (selectedWeek: number | undefined) => {
    if (!selectedWeek || parseWeek(route.query.week) === selectedWeek) return;
    void router.replace({
      query: {
        ...route.query,
        week: String(selectedWeek)
      }
    });
  };

  const initializeWeek = (fallbackWeek: number) => {
    const nextWeek = parseWeek(route.query.week) ?? week.value ?? parseWeek(fallbackWeek) ?? MIN_WEEK;
    week.value = nextWeek;
    syncQuery(nextWeek);
  };

  watch(() => route.query.week, value => {
    const nextWeek = parseWeek(value);
    if (nextWeek !== undefined && nextWeek !== week.value) week.value = nextWeek;
  });

  watch(week, syncQuery);

  return { week, initializeWeek };
};
