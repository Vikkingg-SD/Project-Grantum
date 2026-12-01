import { withConnectedRoute } from '@/connected/withConnectedRoute';
import DraftingScreen from '@/screens/DraftingScreen';

export default withConnectedRoute(DraftingScreen, { view: 'Application', section: 'Drafting' });
