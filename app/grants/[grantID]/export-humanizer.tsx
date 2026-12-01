import { withConnectedRoute } from '@/connected/withConnectedRoute';
import ExportScreen from '@/screens/ExportScreen';

export default withConnectedRoute(ExportScreen, { view: 'Application', section: 'Export' });
