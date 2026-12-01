import { withConnectedRoute } from '@/connected/withConnectedRoute';
import FormTemplatesScreen from '@/screens/FormTemplatesScreen';

export default withConnectedRoute(FormTemplatesScreen, {
  view: 'Application',
  section: 'Form Templates',
});
