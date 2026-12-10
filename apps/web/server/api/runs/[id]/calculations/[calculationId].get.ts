import { fail } from '../../../../lib/demo-http';
import { employeeApi, resourceId } from '../../../../lib/demo-runtime';
import { readTripCalculation } from '../../../../lib/trip-store';

export default employeeApi((event, db, identity) => {
  const calculationId = getRouterParam(event, 'calculationId');
  if (!calculationId || calculationId.length > 160) fail(404, 'CALCULATION_NOT_FOUND', '未找到试算结果');
  return readTripCalculation(db, identity, resourceId(event), calculationId);
});
