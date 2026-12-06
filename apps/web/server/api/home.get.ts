import { listTrips } from '../lib/demo-repository';
import { employeeApi } from '../lib/demo-runtime';

export default employeeApi((_event, db, scope) => ({
  trip: listTrips(db, scope)[0] ?? null,
  todos: [] as { id: string; label: string }[],
}));
