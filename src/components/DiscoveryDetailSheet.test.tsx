import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { mock } from "bun:test";
import { buildJourneyTimeline, type JourneyTimelineEvent } from "../lib/journey-timeline";

// Exercise our UI/state with a controlled modal adapter. Radix owns browser
// focus trapping, Escape, overlay dismissal and return-focus (device check pending).
test("discovery is keyboard-addressable, opens named detail, and returns without navigation", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let closeClass = "";
  let mapTarget: unknown = null;
  const Context = React.createContext({ open: false, setOpen: (_open: boolean) => {} });
  mock.module("@/components/ui/sheet", () => ({
    Sheet: ({ children }: { children: React.ReactNode }) => {
      const [open, setOpen] = React.useState(false);
      return <Context.Provider value={{ open, setOpen }}>{children}</Context.Provider>;
    },
    SheetTrigger: ({ children }: { children: React.ReactElement }) => {
      const ctx = React.useContext(Context);
      return React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        onClick: () => ctx.setOpen(true),
        "aria-haspopup": "dialog",
        "aria-expanded": ctx.open,
      });
    },
    SheetContent: ({
      children,
      closeButtonClassName,
    }: {
      children: React.ReactNode;
      closeButtonClassName: string;
    }) => {
      closeClass = closeButtonClassName;
      return React.useContext(Context).open ? <section role="dialog">{children}</section> : null;
    },
    SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    SheetDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    SheetClose: ({ children }: { children: React.ReactElement }) => {
      const ctx = React.useContext(Context);
      return React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
        onClick: () => {
          (children.props as { onClick?: () => void }).onClick?.();
          ctx.setOpen(false);
        },
      });
    },
  }));
  const { FeaturedDiscoveryCard } = await import("./DiscoveryDetailSheet");
  const place: JourneyTimelineEvent = {
    googlePlaceDetails: {
      formattedAddress: "1 River Road",
      websiteUri: "https://example.invalid/",
      regularOpeningHours: { weekdayDescriptions: ["Monday: 09:00–17:00"] },
    },
    googleAttributions: [{ provider: "Local source", providerUri: "https://source.invalid/" }],
    name: "River Park",
    hasVerifiedDisplayName: true,
    category: "park",
    description: "Unsupported attraction claim",
    atSeconds: 300,
    rating: 4.6,
    userRatingCount: 42,
    photoUrl: "https://example.invalid/already-supplied.jpg",
    location: { lat: 50, lng: -4 },
  };
  let renderer!: ReturnType<typeof TestRenderer.create>;
  try {
    await act(async () => {
      renderer = TestRenderer.create(
        <FeaturedDiscoveryCard
          place={place}
          onShowMap={(value) => {
            mapTarget = value;
          }}
        />,
      );
    });
    const button = renderer.root.findByType("button");
    assert.equal(button.props.type, "button");
    assert.equal(button.props["aria-label"], "View discovery: River Park");
    await act(async () => button.props.onClick());
    assert.equal(renderer.root.findByType("h2").children.join(""), place.name);
    let text = JSON.stringify(renderer.toJSON());
    assert.doesNotMatch(text, /50.00000/);
    assert.match(closeClass, /h-11 w-11/);
    assert.match(closeClass, /rounded-full/);
    assert.match(text, /42/);
    assert.doesNotMatch(text, /A discovery along|Park discovery along|walking|parking|entrance/);
    assert.doesNotMatch(text, /Unsupported attraction claim/);
    assert.equal(renderer.root.findAllByType("a").length, 3);
    assert.match(text, /1 River Road|Monday: 09:00/);
    assert.match(text, /Google Maps/);
    assert.match(text, /Local source/);
    assert.doesNotMatch(text, /Open now/);
    assert.equal(renderer.root.findByType("address").children.join(""), "1 River Road");
    for (const img of renderer.root.findAllByType("img"))
      assert.equal(img.props.src, place.photoUrl);
    await act(async () => renderer.root.findAllByType("img")[0].props.onError());
    assert.equal(renderer.root.findAllByType("img").length, 0);
    const mapButton = renderer.root
      .findAllByType("button")
      .find((b) => b.children.includes("Show on journey map"));
    assert.ok(mapButton);
    await act(async () => mapButton.props.onClick());
    assert.deepEqual(mapTarget, { lat: 50, lng: -4, name: "River Park" });
    assert.equal(renderer.root.findAllByProps({ role: "dialog" }).length, 0);
    await act(async () => renderer.root.findByType("button").props.onClick());
    const back = renderer.root
      .findAllByType("button")
      .find((b) =>
        JSON.stringify(b.children.map((c) => (typeof c === "string" ? c : ""))).includes(
          "Back to journey",
        ),
      );
    assert.ok(back);
    await act(async () => back.props.onClick());
    assert.equal(renderer.root.findAllByProps({ role: "dialog" }).length, 0);
    await act(async () =>
      renderer.update(
        <FeaturedDiscoveryCard
          place={{
            ...place,
            googlePlaceDetails: undefined,
            googleAttributions: undefined,
            rating: NaN,
            userRatingCount: -1,
            location: undefined,
            photoUrl: undefined,
          }}
        />,
      ),
    );
    await act(async () => renderer.root.findByType("button").props.onClick());
    text = JSON.stringify(renderer.toJSON());
    assert.equal(renderer.root.findAllByType("dl").length, 0);
    assert.equal(renderer.root.findAllByProps({ "aria-label": "Place location" }).length, 0);
    assert.doesNotMatch(
      text,
      /NaN|Show on journey map|Visit website|Regular opening hours|1 River Road/,
    );
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    mock.restore();
  }
});

test("timeline carries existing waypoint location without a lookup or timing change", () => {
  const result = buildJourneyTimeline(
    [
      {
        id: "park",
        lat: 50,
        lng: -4,
        primaryType: "park",
        types: ["park"],
        displayName: "River Park",
      },
    ],
    [{ durationSeconds: 300, endLat: 50, endLng: -4 }],
  );
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].location, { lat: 50, lng: -4 });
  assert.equal(result[0].atSeconds, 300);
  assert.equal(result[0].name, "River Park");
});
