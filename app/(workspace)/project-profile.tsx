import { withConnectedRoute } from '@/connected/withConnectedRoute';
import ProjectProfileScreen from '@/screens/ProjectProfileScreen';

export default withConnectedRoute(ProjectProfileScreen, { view: 'Project Profile' });
