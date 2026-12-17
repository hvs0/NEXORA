import { useState } from 'react';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { Shell, type Section } from './components/Shell';
import { ClientsScreen } from './screens/ClientsScreen';
import { LanScreen } from './screens/LanScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PairingScreen } from './screens/PairingScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { TransfersScreen } from './screens/TransfersScreen';

export default function App() {
  return (
    <AuthProvider>
      <Root />
    </AuthProvider>
  );
}

function Root() {
  const { status, user, logout } = useAuth();
  const [section, setSection] = useState<Section>('pairing');

  if (status === 'loading') {
    return (
      <div className="splash" role="status">
        <span className="wordmark-name">NEXORA</span>
      </div>
    );
  }
  if (status === 'signedOut' || !user) return <LoginScreen />;

  return (
    <Shell section={section} onSection={setSection} userName={user.displayName || user.email} onSignOut={() => void logout()}>
      {section === 'pairing' && <PairingScreen />}
      {section === 'devices' && <ClientsScreen />}
      {section === 'transfers' && <TransfersScreen />}
      {section === 'local' && <LanScreen />}
      {section === 'settings' && <SettingsScreen />}
    </Shell>
  );
}
