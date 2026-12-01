import { withConnectedRoute } from '@/connected/withConnectedRoute';
import MyWorksScreen from '@/screens/MyWorksScreen';

export default withConnectedRoute(MyWorksScreen, { view: 'My Works' });
