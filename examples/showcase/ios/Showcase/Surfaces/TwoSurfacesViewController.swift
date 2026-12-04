import ShowcaseUI
import UIKit

/// Two surfaces alive at once on one runtime. `TrailCard` writes the saved trails and `TrailSaved` reads them:
/// one store, because both run in the one JavaScript runtime.
final class TwoSurfacesViewController: StackScreen {
  private var card: SurfaceSlotView!
  private var saved: SurfaceSlotView!
  private let cardRow = StateRowView()
  private let savedRow = StateRowView()
  private let controls = hstack([], spacing: Metrics.space2)
  private let calloutHolder = vstack([])

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Two surfaces"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.two"

    card = SurfaceSlotView(
      name: "TrailCard", height: 150,
      make: { [unowned self] in TrailCard.view(trailId: 1, units: .km, showSave: true, colorScheme: cardScheme) },
      props: { [unowned self] in TrailCard.props(trailId: 1, units: .km, showSave: true, colorScheme: cardScheme) })
    saved = SurfaceSlotView(
      name: "TrailSaved", height: 104,
      make: { [unowned self] in TrailSaved.view(colorScheme: savedScheme) },
      props: { [unowned self] in TrailSaved.props(colorScheme: savedScheme) })
    card.onState = { [weak self] state in self?.cardRow.show(state); self?.refresh() }
    saved.onState = { [weak self] state in self?.savedRow.show(state); self?.refresh() }

    [StatStripView(extra: "one runtime"), card, cardRow, saved, savedRow, controls, calloutHolder].forEach(stack.addArrangedSubview)
    refresh()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    guard isMovingFromParent else { return }
    if card.host != nil { card.close() }
    if saved.host != nil { saved.close() }
    SurfacesViewController.closedNotice = "TrailCard and TrailSaved closed · hosts released"
  }

  private var cardScheme: TrailCard.ColorScheme { traitCollection.isDark ? .dark : .light }
  private var savedScheme: TrailSaved.ColorScheme { traitCollection.isDark ? .dark : .light }

  private func refresh() {
    controls.arrangedSubviews.forEach { $0.removeFromSuperview() }
    calloutHolder.arrangedSubviews.forEach { $0.removeFromSuperview() }
    let cardOpen = card.host != nil
    let savedOpen = saved.host != nil
    if cardOpen {
      let button = makeButton("Close TrailCard", style: .ghost) { [weak self] in self?.card.close(); self?.refresh() }
      button.accessibilityIdentifier = "two.closeCard"
      controls.addArrangedSubview(button)
    }
    if savedOpen && !cardOpen {
      let button = makeButton("Close TrailSaved", style: .ghost) { [weak self] in self?.saved.close(); self?.refresh() }
      button.accessibilityIdentifier = "two.closeSaved"
      controls.addArrangedSubview(button)
    }
    if cardOpen || savedOpen {
      let button = makeButton("Close both", style: .ghost) { [weak self] in
        if self?.card.host != nil { self?.card.close() }
        if self?.saved.host != nil { self?.saved.close() }
        self?.refresh()
      }
      button.accessibilityIdentifier = "two.closeBoth"
      controls.addArrangedSubview(button)
    }
    let callout: UIView =
      switch (cardOpen, savedOpen) {
      case (true, true):
        makeCallout(title: "One runtime", text: "Both surfaces read one store in one runtime. Closing one does not touch the other.")
      case (false, true):
        makeCallout(title: "One closed, one live", text: "TrailCard is closed. TrailSaved is still live and keeps its count.")
      case (true, false):
        makeCallout(title: "One closed, one live", text: "TrailSaved is closed. TrailCard is still live.")
      case (false, false):
        vstack([makeLabel("Mount again to start a new host for each surface.", font: Typography.callout, color: Palette.muted),
                makeCallout(title: "The runtime stays alive", text: "The runtime stays alive by design.")])
      }
    calloutHolder.addArrangedSubview(callout)
  }
}
