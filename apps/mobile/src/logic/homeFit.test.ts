import { describe, expect, it } from 'vitest';
import { LESSONS } from '@mjm/engine';
import { MIN_TOUCH } from '../components/table/layout';
import { en, zhTW } from '../i18n/locales';
import { homePlayArtWidth, homeSmallWindowHeight, homeWindowHeight, isShortHome, LINK_GAP, LINK_HEIGHT, LINK_SLOP, SHORT_HOME_HEIGHT } from './homeFit';

// Home drawn with these sizes (the blurbs left out and the art shrunk on a phone held sideways, the rules and profile
// lines whole on an upright phone, the lessons counted, the short labels, the Play card's art, the links' and the bot
// chips' presses) is rendered in src/screens/HomeFit.render.test.tsx, and the links' padding on the web in
// src/screens/HomeWeb.render.test.tsx.

describe('Home on a phone held sideways', () => {
  it('is short at 844x390, and not on a tablet, an upright phone or a tall window', () => {
    expect(isShortHome({ wide: true, tablet: false, height: 390 })).toBe(true);
    expect(isShortHome({ wide: true, tablet: false, height: SHORT_HOME_HEIGHT })).toBe(false);
    expect(isShortHome({ wide: true, tablet: true, height: 390 })).toBe(false);
    expect(isShortHome({ wide: false, tablet: false, height: 375 })).toBe(false);
  });

  it('shrinks the card art there and leaves the blurbs out, so buttons and links end above the bottom edge', () => {
    expect(homeWindowHeight({ wide: true, tablet: false, height: 390 })).toBeLessThanOrEqual(50);
    // Unchanged where there is room.
    expect(homeWindowHeight({ wide: true, tablet: false, height: 500 })).toBe(110);
    expect(homeWindowHeight({ wide: false, tablet: false, height: 844 })).toBe(104);
    expect(homeWindowHeight({ wide: true, tablet: true, height: 768 })).toBe(215);
  });

  it('gives the small cards less art on a short upright phone, where the full rules line needs the room', () => {
    expect(homeSmallWindowHeight({ wide: false, tablet: false, height: 740 })).toBe(80);
    expect(homeSmallWindowHeight({ wide: false, tablet: false, height: 844 })).toBe(100);
    expect(homeSmallWindowHeight({ wide: true, tablet: false, height: 390 })).toBe(homeWindowHeight({ wide: true, tablet: false, height: 390 }));
  });
});

describe('Home text and touch targets', () => {
  it('draws the text links tall enough for their hitSlop to reach 44 pt', () => {
    expect(LINK_HEIGHT + LINK_SLOP.top + LINK_SLOP.bottom).toBeGreaterThanOrEqual(MIN_TOUCH);
    // A link's press reaches up only as far as the gap to the button above it: a tap on that button's bottom edge stays
    // the button's (the web's padding is the same).
    expect(LINK_SLOP.top).toBeLessThanOrEqual(LINK_GAP - 2);
  });

  it('counts lessons out of the lessons there are', () => {
    expect(LESSONS.length).toBeGreaterThan(6);
  });

  it('has short labels for My clubs and Quick match that fit the narrowest card buttons', () => {
    expect([...zhTW.home.clubs.openShort].length).toBeLessThanOrEqual(3);
    expect(en.home.clubs.openShort.length).toBeLessThanOrEqual(8);
    // Quick match's too: 66 pt wide on a 320 pt phone, under the four characters of 快速配對.
    expect([...zhTW.quickmatch.buttonShort].length).toBeLessThanOrEqual(2);
    expect(en.quickmatch.buttonShort.length).toBeLessThanOrEqual(6);
  });

  it('gives the Play card’s text more of its row on a phone under 360 pt, so 開始打牌 is whole on its button', () => {
    expect(homePlayArtWidth(320)).toBe(112);
    expect(homePlayArtWidth(360)).toBe(156);
    expect(homePlayArtWidth(390)).toBe(156);
  });
});
