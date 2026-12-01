import { withConnectedRoute } from '@/connected/withConnectedRoute';
import DashboardScreen from '@/screens/DashboardScreen';

export default withConnectedRoute(DashboardScreen, { view: 'Dashboard' });
