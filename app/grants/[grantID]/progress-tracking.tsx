import { withConnectedRoute } from '@/connected/withConnectedRoute';
import ProgressTrackingScreen from '@/screens/ProgressTrackingScreen';

export default withConnectedRoute(ProgressTrackingScreen, {
  view: 'Application',
  section: 'Progress Tracking',
});
