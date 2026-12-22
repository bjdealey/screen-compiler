import { ActionButton } from './ActionButton';
import { Panel } from './Panel';
import { Toggle } from './Toggle';

export interface SettingsFormProps {
  shopName: string;
  openForOrders?: boolean;
  onSave?: () => void;
}

/** The shop settings. */
export function SettingsForm({ shopName, openForOrders = true, onSave }: SettingsFormProps) {
  return (
    <Panel title={shopName} actions={<ActionButton onClick={onSave}>Save</ActionButton>}>
      <Toggle label="Open for orders" on={openForOrders} />
    </Panel>
  );
}
