import ShowcaseInstruments
import UIKit

/// About these numbers: how each number in the app is measured on this device. Every line says what the iOS
/// adapters do (`FrameRecorder`, `MemorySampler`, `SurfaceClock`, `CycleRunner`, `ColdSampleStore`); when the
/// conditions are not representative, the page says why with the reasons of the "Not representative" rule.
final class AboutNumbersViewController: StackScreen {
  private struct Sheet {
    let key: String
    let tab: String
    let title: String
    let what: String
    let source: String
    let unit: String
    let sampling: String
  }

  private static let sheets = [
    Sheet(
      key: "frameInterval", tab: "frame interval", title: "Time between two frames",
      what: "The time between two ticks of the main thread. Frame rate and dropped frames come from the same samples. "
        + "It is the cadence of the main thread, not of frames reaching the glass.",
      source: "CADisplayLink timestamps, main run loop, .common mode, up to the display maximum",
      unit: "ms, one decimal",
      sampling: "Every tick while a readout is on screen, into a preallocated buffer of 14,400 frames. The Compare "
        + "readouts use the last 1 s, refreshed twice a second: frame rate is the ticks counted, frame interval the "
        + "median, dropped frames those past 1.5 times the refresh period."),
    Sheet(
      key: "memory", tab: "memory", title: "Footprint of the whole process",
      what: "One process, so never a number per list. Only whole-process deltas.",
      source: "task_info, TASK_VM_INFO, phys_footprint",
      unit: "MB, one decimal",
      sampling: "2 Hz while a readout is visible, and once at each marked event: a mount, a close, each cycle."),
    Sheet(
      key: "showToFirstFrame", tab: "show to first frame", title: "From request to first frame",
      what: "From the host asking for a surface to the first frame after it is live, with the boot stages inside. "
        + "It is not first paint.",
      source: "mach_continuous_time, SurfaceTimings, first CADisplayLink callback after live",
      unit: "ms, one decimal",
      sampling: "Cold: the first surface after launch, one sample per launch; the last 10 launches of this build are "
        + "kept with their conditions. Warm: one sample each time a surface opens on a ready runtime."),
    Sheet(
      key: "cycles", tab: "cycles", title: "Mount and unmount, 20 times",
      what: "Create a surface, wait for live, wait 500 ms, close it, ask the JavaScript engine to collect, wait "
        + "500 ms, then sample memory. Without the request, closed surfaces wait in memory until the engine collects "
        + "on its own. The runtime stays alive by design.",
      source: "phys_footprint after each cycle and a JavaScript collection, with the hosts still live and the host "
        + "objects still reachable",
      unit: "KB per cycle, least-squares slope over cycles 5 to 20",
      sampling: "20 cycles, one sample per cycle."),
  ]

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "About these numbers"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.about"

    let conditions = ConditionsProbe.current()
    if !conditions.isRepresentative {
      let callout = makeToneCallout(
        title: "Why results are stamped",
        text: ConditionsView.reasonSentence(conditions)
          + " Its results carry the stamp Not representative and are never mixed with other results.",
        tone: .risk)
      callout.accessibilityIdentifier = "about.stamped"
      stack.addArrangedSubview(callout)
    }
    let lead = makeLabel("Every number in this app is measured on this device, and this page says how.",
                         font: UIFontMetrics(forTextStyle: .title3).scaledFont(for: .systemFont(ofSize: 20, weight: .semibold)))
    lead.accessibilityIdentifier = "about.lead"
    stack.addArrangedSubview(lead)
    Self.sheets.forEach { stack.addArrangedSubview(makeSheet($0)) }
    let not = makeToneCallout(
      title: "What these numbers are not",
      text: "A simulator is not a device, and Debug is not Release. With both lists on screen the readouts are for "
        + "the whole process. iOS and Android numbers are never compared. "
        + "The Nitro UI list is given each photo already decoded, as the native list decodes its own once: from a loader, a fast-scrolled row could show its text a frame before its photo.",
      tone: .react)
    not.accessibilityIdentifier = "about.not"
    stack.addArrangedSubview(not)
    stack.addArrangedSubview(makeLabel("This device now", font: Typography.heading))
    let device = ConditionsView(conditions, style: .detail)
    device.accessibilityIdentifier = "about.conditions"
    stack.addArrangedSubview(device)
  }

  /// One metric sheet: its tab, a title, then What, Source, Unit and Sampling.
  private func makeSheet(_ sheet: Sheet) -> UIView {
    let tab = TagLabel(sheet.tab, tone: .ink)
    let rows: [UIView] = [
      ("What", sheet.what, false), ("Source", sheet.source, true), ("Unit", sheet.unit, true), ("Sampling", sheet.sampling, false),
    ].map { name, value, mono in
      let label = makeLabel(name, font: Typography.caption, color: Palette.muted, lines: 1)
      label.widthAnchor.constraint(equalToConstant: 72).isActive = true
      let text = makeLabel(value, font: mono ? UIFont.monospacedSystemFont(ofSize: 12, weight: .regular) : Typography.caption)
      return hstack([label, text], spacing: 10, alignment: .firstBaseline)
    }
    let column = vstack([hstack([tab, UIView()]), makeLabel(sheet.title, font: Typography.heading)] + rows, spacing: 6)
    column.setCustomSpacing(Metrics.space2, after: column.arrangedSubviews[1])
    let plate = PlateView(content: column, fill: Palette.paper, edge: Palette.hairline, padding: Metrics.space4)
    plate.accessibilityIdentifier = "about.sheet.\(sheet.key)"
    return plate
  }
}
