import { strings } from '@workforce/i18n';
import { Button, Card, Message, T } from '@workforce/mobile';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { useRef, useState } from 'react';
import { View } from 'react-native';

const t = strings('en');

/** Back camera for a sick note or ticket. Returns a small JPEG (about 100 KB) as bytes. */
export function PhotoTaker({ onDone, onCancel }: { onDone: (photo: { uri: string; bytes: ArrayBuffer }) => void; onCancel: () => void }) {
  const [perm, ask] = useCameraPermissions();
  const cam = useRef<CameraView>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!perm?.granted) {
    return (
      <Card>
        <T style={{ fontSize: 18 }}>{t.needCamera}</T>
        <Button label={t.allow} onPress={ask} />
        <Button label={t.back} kind="quiet" onPress={onCancel} />
      </Card>
    );
  }
  return (
    <View>
      <View style={{ height: 420, borderRadius: 24, overflow: 'hidden', backgroundColor: '#000' }}>
        <CameraView ref={cam} style={{ flex: 1 }} facing="back" animateShutter={false} />
      </View>
      <Message error={error} />
      <Button label={t.takePhoto} kind="highlight" busy={busy} onPress={async () => {
        setBusy(true);
        try {
          const shot = await cam.current?.takePictureAsync({ quality: 0.6, skipProcessing: true });
          if (!shot?.uri) throw new Error('No photo');
          const out = await manipulateAsync(shot.uri, [{ resize: { width: 1200 } }], { compress: 0.6, format: SaveFormat.JPEG });
          const bytes = await new File(out.uri).arrayBuffer();
          onDone({ uri: out.uri, bytes });
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
        setBusy(false);
      }} />
      <Button label={t.back} kind="quiet" onPress={onCancel} />
    </View>
  );
}
