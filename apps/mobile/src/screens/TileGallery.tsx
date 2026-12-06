/**
 * Developer gallery for the tile faces (web only, open the app with #tiles). Every tile at the sizes the app draws
 * (12 and 14 px in the smallest melds, 16 px in a small claim button, 20 px in ponds and melds, 28, 40 and 50 px in the
 * hand), claimed tiles turned as a meld draws them, the rings a tile can wear, the key tiles on every table look and
 * every tile back, with the colour-blind marks off or on. e2e/colour-audit.cjs screenshots it, on every table look, and
 * checks which tiles colour alone tells apart (docs/DESIGN.md, "Colour-blind marks").
 *
 * The hash may carry `marks=1` and `theme=<id>` (#tiles&marks=1&theme=midnight); the switch and the chips change
 * them here without saving anything.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { kindInfo, type Kind } from '@mjm/engine';
import { Text } from '../components/Text';
import { Tile, TileBackPreview } from '../components/Tile';
import { Chip, Row, Toggle } from '../components/Ui';
import { DisplayScaleOverride } from '../display/DisplayScale';
import { TILE_BACKS } from '../monetisation/cosmetics';
import { TABLE_THEMES, TableThemeContext, themeById, themeName } from '../themes';
import { useT } from '../i18n';
import { colors } from '../theme';
import { galleryOptions, GALLERY_RINGS, GALLERY_SIZES, LOOK_KINDS, ringProps, TURNED_KINDS } from './tileGallery';

const ALL_KINDS: Kind[] = Array.from({ length: 42 }, (_, k) => k);

export function TileGallery({ hash = '' }: { hash?: string }) {
  const { t } = useT();
  const initial = useMemo(() => galleryOptions(hash, TABLE_THEMES.map((th) => th.id)), [hash]);
  const [marks, setMarks] = useState(initial.marks);
  const [themeId, setThemeId] = useState(initial.theme);
  const theme = themeById(themeId);
  const override = useMemo(() => ({ colourMarks: marks }), [marks]);
  return (
    <DisplayScaleOverride value={override}>
      <TableThemeContext.Provider value={theme}>
        <ScrollView style={styles.root} contentContainerStyle={styles.content} testID="tile-gallery">
          <View style={styles.card}>
            <Toggle label={t('settings.display.marks')} value={marks} onChange={setMarks} />
          </View>
          <Row style={styles.chips}>
            {TABLE_THEMES.map((th) => (
              <Chip key={th.id} label={themeName(th)} selected={th.id === theme.id} onPress={() => setThemeId(th.id)} />
            ))}
          </Row>
          <Text style={styles.h}>{t('settings.display.gallery.every')}</Text>
          {GALLERY_SIZES.map((w) => (
            <View key={w} style={[styles.felt, { backgroundColor: theme.felt }]} testID={`gallery-size-${w}`}>
              <Text style={styles.label}>{`${w} px`}</Text>
              <View style={styles.grid}>
                {ALL_KINDS.map((k) => (
                  <View key={k} testID={`cell-${w}-${kindInfo(k).code}`}>
                    <Tile kind={k} size={w} />
                  </View>
                ))}
              </View>
            </View>
          ))}
          <Text style={styles.h}>{t('settings.display.gallery.turned')}</Text>
          <View style={[styles.felt, styles.grid, { backgroundColor: theme.felt }]}>
            {GALLERY_SIZES.map((w) => (
              <View key={w} style={styles.grid} testID={`turned-${w}`}>
                {TURNED_KINDS.map((k) => (
                  <Tile key={k} kind={k} size={w} rotated />
                ))}
              </View>
            ))}
          </View>
          <Text style={styles.h}>{t('settings.display.gallery.rings')}</Text>
          <View style={[styles.felt, { backgroundColor: theme.felt }]}>
            {GALLERY_SIZES.map((w) => (
              <View key={w} style={styles.grid}>
                {GALLERY_RINGS.map((ring) => {
                  const { highlight, selected } = ringProps(ring);
                  return (
                    <View key={ring} style={[styles.ringCell, selected && styles.raised]} testID={`ring-${w}-${ring}`}>
                      <Tile kind={4} size={w} highlight={highlight} selected={selected} />
                    </View>
                  );
                })}
              </View>
            ))}
          </View>
          <Text style={styles.h}>{t('settings.display.gallery.looks')}</Text>
          {TABLE_THEMES.map((th) => (
            <TableThemeContext.Provider key={th.id} value={th}>
              <View style={[styles.felt, { backgroundColor: th.felt }]} testID={`look-${th.id}`}>
                <Text style={styles.label}>{themeName(th)}</Text>
                <View style={styles.grid}>
                  {LOOK_KINDS.map((k) => (
                    <Tile key={k} kind={k} size={20} />
                  ))}
                  <Tile kind={4} size={20} highlight="good" />
                  <Tile kind={5} size={20} highlight="bad" />
                </View>
              </View>
            </TableThemeContext.Provider>
          ))}
          <Text style={styles.h}>{t('settings.display.gallery.backs')}</Text>
          <View style={[styles.felt, styles.grid, { backgroundColor: theme.felt }]}>
            {TILE_BACKS.map((b) => (
              <TileBackPreview key={b.id} back={b} w={28} />
            ))}
          </View>
        </ScrollView>
      </TableThemeContext.Provider>
    </DisplayScaleOverride>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#173B5C' },
  content: { padding: 16, gap: 12 },
  card: { backgroundColor: colors.cream, borderRadius: 16, padding: 10 },
  chips: { flexWrap: 'wrap', rowGap: 8 },
  h: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  felt: { padding: 10, borderRadius: 12, gap: 8 },
  label: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'flex-end' },
  ringCell: { padding: 4 },
  // A selected tile is drawn 10 px higher.
  raised: { paddingTop: 14 },
});
