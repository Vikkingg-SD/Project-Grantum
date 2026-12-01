import { withConnectedRoute } from '@/connected/withConnectedRoute';
import AuditScreen from '@/screens/AuditScreen';

export default withConnectedRoute(AuditScreen, { view: 'Application', section: 'Audit' });
