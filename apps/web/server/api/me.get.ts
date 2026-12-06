import { employeeApi } from '../lib/demo-runtime';

export default employeeApi((_event, _db, identity) => identity);
