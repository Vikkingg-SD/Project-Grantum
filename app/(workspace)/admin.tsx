import { withConnectedRoute } from '@/connected/withConnectedRoute';
import AdminScreen from '@/screens/AdminScreen';

export default withConnectedRoute(AdminScreen, { view: 'Staff' });
