import { withConnectedRoute } from '@/connected/withConnectedRoute';
import PersonalSettingsScreen from '@/screens/PersonalSettingsScreen';

export default withConnectedRoute(PersonalSettingsScreen, { view: 'Settings' });
