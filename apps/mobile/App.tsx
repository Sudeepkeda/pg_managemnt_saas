import { ApiError } from '@pg/shared';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { api } from './src/api';
import { AuthProvider, useAuth } from './src/auth';
import { AdminCustomers, AdminDashboard, AdminTenantDetail } from './src/screens/admin';
import { AccountScreen, LoginScreen, NotificationsScreen } from './src/screens/common';
import { OwnerDashboard, OwnerMore, PropertiesScreen, RoomsScreen, StudentDetailScreen, StudentsScreen } from './src/screens/owner';
import { ActivityScreen, AnnouncementsScreen, ComplaintDetailScreen, ComplaintsScreen, DepositsScreen, ExpensesScreen, InvoiceDetailScreen, InvoicesScreen, PaymentDetailScreen, PaymentsScreen, ReceiptsScreen, ReportsScreen, StaffScreen } from './src/screens/ownerMoney';
import {
  ComplaintViewScreen,
  InvoiceViewScreen,
  PayScreen,
  ProfileScreen,
  ReceiptViewScreen,
  RentScreen,
  RoomScreen,
  StudentAnnouncementsScreen,
  StudentComplaintsScreen,
  StudentDashboard,
  StudentMore,
  StudentPaymentsScreen,
  StudentReceiptsScreen,
} from './src/screens/student';
import { c } from './src/ui';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

const Stack = createNativeStackNavigator<any>();
const Tab = createBottomTabNavigator<any>();

const stackOptions = { headerTintColor: c.accent, headerTitleStyle: { fontWeight: '700' as const, color: c.ink }, headerBackButtonDisplayMode: 'minimal' as const };

/** Tab icons are plain initials, so no icon font has to be bundled. */
const tabOptions = ({ route }: any) => ({
  headerTintColor: c.ink,
  headerTitleStyle: { fontWeight: '700' as const },
  tabBarActiveTintColor: c.accent,
  tabBarInactiveTintColor: c.muted,
  tabBarIcon: ({ color }: { color: string }) => <Text style={{ color, fontWeight: '800', fontSize: 15 }}>{String(route.name)[0]}</Text>,
});

function BellButton({ navigation }: { navigation: any }) {
  const unread = useQuery({ queryKey: ['notifications'], queryFn: () => api.get('/notifications'), refetchInterval: 60_000 });
  const count = unread.data?.unread ?? 0;
  return (
    <Text accessibilityRole="button" onPress={() => navigation.navigate('Notifications')} style={{ color: c.accent, fontWeight: '700', paddingHorizontal: 14 }}>
      Alerts{count ? ` (${count})` : ''}
    </Text>
  );
}

const withBell = ({ navigation }: any) => ({ headerRight: () => <BellButton navigation={navigation} /> });

function AdminTabs() {
  return (
    <Tab.Navigator screenOptions={tabOptions}>
      <Tab.Screen name="Dashboard" component={AdminDashboard} options={withBell} />
      <Tab.Screen name="Customers" component={AdminCustomers} />
      <Tab.Screen name="Account" component={AccountScreen} />
    </Tab.Navigator>
  );
}

function OwnerTabs() {
  const { can } = useAuth();
  return (
    <Tab.Navigator screenOptions={tabOptions}>
      <Tab.Screen name="Dashboard" component={OwnerDashboard} options={withBell} />
      {can('students') && <Tab.Screen name="Students" component={StudentsScreen} />}
      {can('rent') && <Tab.Screen name="Invoices" component={InvoicesScreen} options={{ title: 'Rent' }} />}
      {can('payments') && <Tab.Screen name="Payments" component={PaymentsScreen} />}
      <Tab.Screen name="More" component={OwnerMore} />
    </Tab.Navigator>
  );
}

function StudentTabs() {
  return (
    <Tab.Navigator screenOptions={tabOptions}>
      <Tab.Screen name="Home" component={StudentDashboard} options={withBell} />
      <Tab.Screen name="Rent" component={RentScreen} />
      <Tab.Screen name="Pay" component={PayScreen} options={{ title: 'Make payment', tabBarLabel: 'Pay' }} />
      <Tab.Screen name="Complaints" component={StudentComplaintsScreen} />
      <Tab.Screen name="More" component={StudentMore} />
    </Tab.Navigator>
  );
}

function Root() {
  const { me, loading } = useAuth();
  if (loading) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg }}><ActivityIndicator color={c.accent} /></View>;
  if (!me) return <LoginScreen />;
  const role = me.user.role;
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={stackOptions}>
        {role === 'super_admin' && (
          <>
            <Stack.Screen name="Tabs" component={AdminTabs} options={{ headerShown: false }} />
            <Stack.Screen name="TenantDetail" component={AdminTenantDetail} options={{ title: 'Customer' }} />
          </>
        )}
        {role === 'student' && (
          <>
            <Stack.Screen name="Tabs" component={StudentTabs} options={{ headerShown: false }} />
            <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: 'My profile' }} />
            <Stack.Screen name="Room" component={RoomScreen} options={{ title: 'My room' }} />
            <Stack.Screen name="InvoiceView" component={InvoiceViewScreen} options={{ title: 'Invoice' }} />
            <Stack.Screen name="StudentPayments" component={StudentPaymentsScreen} options={{ title: 'Payment history' }} />
            <Stack.Screen name="StudentReceipts" component={StudentReceiptsScreen} options={{ title: 'Receipts' }} />
            <Stack.Screen name="ComplaintView" component={ComplaintViewScreen} options={{ title: 'Complaint' }} />
            <Stack.Screen name="StudentAnnouncements" component={StudentAnnouncementsScreen} options={{ title: 'Announcements' }} />
          </>
        )}
        {(role === 'owner' || role === 'staff') && (
          <>
            <Stack.Screen name="Tabs" component={OwnerTabs} options={{ headerShown: false }} />
            <Stack.Screen name="StudentDetail" component={StudentDetailScreen} options={{ title: 'Student' }} />
            <Stack.Screen name="InvoiceDetail" component={InvoiceDetailScreen} options={{ title: 'Invoice' }} />
            <Stack.Screen name="PaymentDetail" component={PaymentDetailScreen} options={{ title: 'Payment' }} />
            <Stack.Screen name="Rooms" component={RoomsScreen} options={{ title: 'Rooms & beds' }} />
            <Stack.Screen name="Receipts" component={ReceiptsScreen} />
            <Stack.Screen name="Deposits" component={DepositsScreen} options={{ title: 'Security deposits' }} />
            <Stack.Screen name="Expenses" component={ExpensesScreen} />
            <Stack.Screen name="Complaints" component={ComplaintsScreen} />
            <Stack.Screen name="ComplaintDetail" component={ComplaintDetailScreen} options={{ title: 'Complaint' }} />
            <Stack.Screen name="Announcements" component={AnnouncementsScreen} />
            <Stack.Screen name="Reports" component={ReportsScreen} />
            <Stack.Screen name="Properties" component={PropertiesScreen} />
            <Stack.Screen name="Staff" component={StaffScreen} />
            <Stack.Screen name="Activity" component={ActivityScreen} options={{ title: 'Activity log' }} />
          </>
        )}
        {/* Shared by every role. An admin's Account is its own tab, so it is only a stack screen for the others. */}
        <Stack.Screen name="ReceiptView" component={ReceiptViewScreen} options={{ title: 'Receipt' }} />
        <Stack.Screen name="Notifications" component={NotificationsScreen} />
        {role !== 'super_admin' && <Stack.Screen name="Account" component={AccountScreen} options={{ title: 'Account settings' }} />}
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <StatusBar style="dark" />
          <Root />
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
