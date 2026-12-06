/**
 * Settings → Display: tile size and text size, each Normal / Large / Extra large (src/display), and the colour-blind
 * marks (components/tileMarks.ts), off until the player turns them on. The choice is saved under its own storage key and
 * shows straight away in the preview rows. The previews are pictures of what the switches change, hidden from screen
 * readers on every platform: the native props for iOS and Android, `aria-hidden` for the web (react-native-web reads
 * only that).
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { KIND_DRAGON, KIND_FLOWER } from '@mjm/engine';
import { useT } from '../i18n';
import { useDisplayScale } from '../display/DisplayScale';
import { SCALE_STEPS, TEXT_SCALES, TILE_SCALES } from '../display/scale';
import { Tile, scaledTile } from './Tile';
import { Card, Chip, H2, P, Row, Toggle } from './Ui';

const PREVIEW = [0, 9, 18, 27, 31] as const;
/** What the marks change: a plant and a season of one number, the red and green dragons, and a tile ringed right and one ringed wrong. */
const MARKS_PREVIEW = [
  { kind: KIND_FLOWER },
  { kind: KIND_FLOWER + 4 },
  { kind: KIND_DRAGON },
  { kind: KIND_DRAGON + 1 },
  { kind: 4, highlight: 'good' },
  { kind: 5, highlight: 'bad' },
] as const;

export function DisplaySettings() {
  const { t } = useT();
  const d = useDisplayScale();
  return (
    <Card testID="display-settings">
      <H2>{t('settings.display.title')}</H2>
      <View style={styles.item}>
        <P>{t('settings.display.tiles')}</P>
        <Row style={styles.chips}>
          {TILE_SCALES.map((s, i) => (
            <Chip key={s} label={t(`settings.display.${SCALE_STEPS[i]}`)} selected={d.tileScale === s} onPress={() => d.setTileScale(s)} />
          ))}
        </Row>
        <View style={styles.preview} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="tiles-preview">
          {PREVIEW.map((k) => (
            <Tile key={k} kind={k} size={scaledTile('sm', d.tileScale)} />
          ))}
        </View>
        <P dim>{t('settings.display.tilesHelp')}</P>
      </View>
      <View style={styles.item}>
        <P>{t('settings.display.text')}</P>
        <Row style={styles.chips}>
          {TEXT_SCALES.map((s, i) => (
            <Chip key={s} label={t(`settings.display.${SCALE_STEPS[i]}`)} selected={d.textScale === s} onPress={() => d.setTextScale(s)} />
          ))}
        </Row>
        <P>{t('settings.display.sample')}</P>
        <P dim>{t('settings.display.textHelp')}</P>
        {d.osScale > 1 && <P dim>{t('settings.display.osFloor', { pct: Math.round(d.osScale * 100) })}</P>}
      </View>
      <View style={styles.item}>
        <Toggle label={t('settings.display.marks')} value={d.colourMarks} onChange={d.setColourMarks} />
        <View style={styles.preview} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="marks-preview">
          {MARKS_PREVIEW.map((p) => (
            <View key={p.kind} style={styles.marksTile}>
              <Tile kind={p.kind} size={scaledTile('sm', d.tileScale)} highlight={'highlight' in p ? p.highlight : undefined} />
            </View>
          ))}
        </View>
        <P dim>{t('settings.display.marksHelp')}</P>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  item: { gap: 6 },
  chips: { flexWrap: 'wrap', rowGap: 8 },
  preview: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, rowGap: 4, paddingVertical: 4 },
  // Room for a ring, and the mark that sits over it.
  marksTile: { padding: 4 },
});
