import ShowcaseInstruments
import ShowcaseUI
import UIKit

/// Proof that nothing stays alive after closing. The inspector lists the surfaces the app opened (from the
/// registry), with their state, whether the host object still exists, and how long each took to show. Memory is the
/// whole process, sampled once per event. "Run 20 cycles" runs `CycleRunner` through `CycleStore`, which the memory
/// chart reads.
final class LifecycleViewController: StackScreen {
  private let strip = StatStripView(extra: "one runtime")
  private let table = vstack([], spacing: 6)
  private let memoryValue = makeLabel("No data yet", font: Typography.number, color: Palette.ink, lines: 1)
  private let memoryScope = makeLabel("whole process", font: Typography.caption, color: Palette.muted)
  private let reachableValue = makeLabel("", font: Typography.number, color: Palette.ink, lines: 1)
  private let reachable = UIStackView()
  private let source = makeLabel("No sample yet. Mount a surface to take the first one. Memory: phys_footprint, n = 1 sample per event.",
                                 font: Typography.caption, color: Palette.muted)
  private let controls = vstack([], spacing: Metrics.space2)
  private let result = makeLabel(font: Typography.micro, color: Palette.ink)
  private let tray = UIView()
  private var slots: [(tracker: SurfaceTracker, host: SurfaceHostView)] = []
  private var weakHosts: [WeakBox] = []
  private lazy var runner = CycleRunner(tray: tray)
  private var tableNeedsRefresh = false

  private final class WeakBox {
    weak var host: SurfaceHostView?
    init(_ host: SurfaceHostView) { self.host = host }
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Lifecycle inspector"
    navigationItem.largeTitleDisplayMode = .never
    view.accessibilityIdentifier = "screen.lifecycle"
    memoryValue.accessibilityIdentifier = "lifecycle.memory"
    reachableValue.accessibilityIdentifier = "lifecycle.reachable"
    result.accessibilityIdentifier = "lifecycle.result"

    let inspector = PlateView(content: vstack([TagLabel("inspector", tone: .muted, filled: false), table], spacing: Metrics.space2),
                              fill: Palette.paper, edge: Palette.hairline)
    let memory = vstack([makeLabel("Memory", font: Typography.caption, color: Palette.muted),
                         hstack([memoryValue, makeLabel("MB", font: Typography.caption, color: Palette.muted)], alignment: .lastBaseline),
                         memoryScope], spacing: 2)
    reachable.axis = .vertical
    reachable.spacing = 2
    [makeLabel("Host objects still reachable", font: Typography.caption, color: Palette.muted),
     hstack([reachableValue, makeLabel("objects", font: Typography.caption, color: Palette.muted)], alignment: .lastBaseline),
     makeLabel("weak references that are not nil", font: Typography.caption, color: Palette.muted)].forEach(reachable.addArrangedSubview)
    reachable.isHidden = true
    let conditions = ConditionsProbe.current()
    let stamp = conditions.isRepresentative ? "" :
      "\nNot representative: " + conditions.notRepresentativeReasons.map(\.rawValue).joined(separator: ", ")
    let conditionsLine = makeLabel(
      "\(conditions.deviceModel) · \(conditions.osVersion) · \(conditions.buildConfiguration.rawValue) · "
        + "\(conditions.bundleSource.rawValue) · \(Int(conditions.refreshRateHz)) Hz\(stamp)",
      font: Typography.micro, color: conditions.isRepresentative ? Palette.muted : Palette.risk)

    // Hosts of "Mount two surfaces" and of the cycles mount here: in the window, with a size, out of sight.
    tray.alpha = 0.01
    tray.isUserInteractionEnabled = false
    tray.heightAnchor.constraint(equalToConstant: 160).isActive = true

    [strip, inspector, memory, reachable, source, conditionsLine, controls, result, tray].forEach(stack.addArrangedSubview)
    SurfaceRegistry.shared.observe(owner: self) { [weak self] in self?.refreshTable() }
    refreshTable()
    showControls()
  }

  override func viewIsAppearing(_ animated: Bool) {
    super.viewIsAppearing(animated)
    if tableNeedsRefresh { refreshTable() }
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isMovingFromParent { closeAll() }
  }

  /// Rebuilds the table now while the screen is in a window, otherwise when it appears again: outside a window the
  /// stack view would keep every old row (see `ChartSheetView.refresh()`).
  private func refreshTable() {
    guard view.window != nil else {
      tableNeedsRefresh = true
      return
    }
    tableNeedsRefresh = false
    table.arrangedSubviews.forEach { $0.removeFromSuperview() }
    let records = SurfaceRegistry.shared.records.suffix(6)
    guard !records.isEmpty else {
      table.addArrangedSubview(makeLabel("No surfaces mounted.", font: Typography.callout, color: Palette.muted))
      return
    }
    table.addArrangedSubview(hstack([
      makeLabel("Surface · state", font: Typography.micro, color: Palette.muted), UIView(),
      makeLabel("Host object", font: Typography.micro, color: Palette.muted),
      makeLabel("Mounted in", font: Typography.micro, color: Palette.muted),
    ], spacing: Metrics.space3))
    for record in records {
      let tag = SurfaceTagView(name: record.name)
      tag.show(record.state, note: nil)
      let hostText: String
      if record.host == nil { hostText = "released" }
      else if case .closed = record.state { hostText = "held" }
      else { hostText = "alive" }
      let mounted = record.showMs.map { "\(Format.oneDecimal($0)) ms" } ?? "–"
      let row = hstack([tag, UIView(), makeLabel(hostText, font: Typography.micro, color: Palette.ink, lines: 1),
                        makeLabel(mounted, font: Typography.micro, color: record.host == nil ? Palette.muted : Palette.ink, lines: 1)],
                       spacing: Metrics.space3)
      row.accessibilityIdentifier = "lifecycle.row"
      table.addArrangedSubview(row)
    }
  }

  private func showControls() {
    controls.arrangedSubviews.forEach { $0.removeFromSuperview() }
    if slots.isEmpty {
      let mount = makeButton("Mount two surfaces", style: .ghost) { [weak self] in self?.mountTwo() }
      mount.accessibilityIdentifier = "lifecycle.mountTwo"
      let run = makeButton("Run 20 cycles", style: .primary, wide: true) { [weak self] in self?.runCycles() }
      run.accessibilityIdentifier = "lifecycle.run"
      // The long check (100 cycles): is the footprint flat after the first few? Not kept for the chart, which draws the
      // 20 cycles.
      let long = makeButton("Run 100 cycles (long check)", style: .ghost) { [weak self] in self?.runLongCheck() }
      long.accessibilityIdentifier = "lifecycle.run100"
      controls.addArrangedSubview(mount)
      controls.addArrangedSubview(run)
      controls.addArrangedSubview(long)
    } else {
      let close = makeButton("Close both", style: .ghost) { [weak self] in self?.closeBoth() }
      close.accessibilityIdentifier = "lifecycle.closeBoth"
      controls.addArrangedSubview(close)
    }
  }

  private func sampleMemory(scope: String) {
    guard let bytes = MemorySampler.footprintBytes() else { return }
    memoryValue.text = Format.oneDecimal(MemoryMath.megabytes(Double(bytes)))
    memoryScope.text = scope
    source.text = "Memory: phys_footprint, n = 1 sample per event."
  }

  private func mountTwo() {
    let card = SurfaceTracker(name: "TrailCard")
    card.willCreateHost()
    let cardHost = TrailCard.view(trailId: 1, units: .km)
    card.attach(cardHost)
    let detail = SurfaceTracker(name: "TrailDetail")
    detail.willCreateHost()
    let detailHost = TrailDetail.view(trailId: 1)
    detail.attach(detailHost)
    slots = [(card, cardHost), (detail, detailHost)]
    for (index, host) in [cardHost, detailHost].enumerated() {
      host.frame = CGRect(x: 0, y: CGFloat(index) * 80, width: tray.bounds.width, height: 80)
      tray.addSubview(host)
    }
    reachable.isHidden = true
    var pending = 2
    for slot in slots {
      slot.tracker.onState = { [weak self] state in
        guard case .live = state else { return }
        pending -= 1
        if pending == 0 { self?.sampleMemory(scope: "whole process") }
      }
    }
    showControls()
  }

  private func closeBoth() {
    let before = MemorySampler.footprintBytes()
    weakHosts = slots.map { WeakBox($0.host) }
    closeAll()
    showControls()
    Task { @MainActor [weak self] in
      try? await Task.sleep(nanoseconds: 1_000_000_000)
      guard let self else { return }
      SurfaceRegistry.shared.sweep()
      guard let before, let after = MemorySampler.footprintBytes() else { return }
      let delta = MemoryMath.deltaMB(beforeBytes: Double(before), afterBytes: Double(after))
      memoryValue.text = Format.oneDecimal(MemoryMath.megabytes(Double(after)))
      memoryScope.text = "delta \(delta >= 0 ? "+" : "")\(Format.oneDecimal(delta)) MB, whole process"
      source.text = "Memory: phys_footprint, n = 1 sample per event."
      reachableValue.text = String(weakHosts.filter { $0.host != nil }.count)
      reachable.isHidden = false
      controls.addArrangedSubview(makeCallout(title: "Note", text: "The runtime stays alive by design. Run 20 cycles to see the trend."))
    }
  }

  private func closeAll() {
    for slot in slots {
      slot.host.close()
      slot.host.removeFromSuperview()
    }
    slots = []
    SurfaceRegistry.shared.sweep()
  }

  private func runCycles() {
    guard !runner.isRunning, !CycleStore.shared.isRunning else { return }
    controls.isUserInteractionEnabled = false
    memoryValue.text = "Measuring"
    memoryScope.text = "whole process"
    result.text = "Measuring · cycle 0 of 20"
    Task { @MainActor [weak self] in
      guard let self else { return }
      // The shared store keeps the result for the memory chart, which draws the same run.
      let kept = await CycleStore.shared.run(runner) { [weak self] index in self?.result.text = "Measuring · cycle \(index) of 20" }
      controls.isUserInteractionEnabled = true
      guard let cycles = kept?.cycles, let last = cycles.last, let first = cycles.first else {
        result.text = "Run discarded: a host did not reach live within 10 s."
        memoryValue.text = "No data yet"
        return
      }
      let slope = MemoryMath.slopeKBPerCycle(footprintsBytes: cycles.map { Double($0.footprintBytes) })
      memoryValue.text = Format.oneDecimal(MemoryMath.megabytes(Double(last.footprintBytes)))
      memoryScope.text = "after cycle 20, whole process"
      reachableValue.text = String(last.reachableHosts)
      reachable.isHidden = false
      result.text = """
        Slope across cycles 5 to 20: \(slope.map(Format.oneDecimal) ?? "–") KB per cycle (least squares)
        Footprint after cycle 1: \(Format.oneDecimal(MemoryMath.megabytes(Double(first.footprintBytes)))) MB · \
        after cycle 20: \(Format.oneDecimal(MemoryMath.megabytes(Double(last.footprintBytes)))) MB
        Hosts live after the last cycle: \(last.liveHosts) · host objects still reachable: \(last.reachableHosts)
        n = \(cycles.count) cycles · the runtime stays alive by design
        """
    }
  }

  private func runLongCheck() {
    guard !runner.isRunning, !CycleStore.shared.isRunning else { return }
    let count = 100
    controls.isUserInteractionEnabled = false
    memoryValue.text = "Measuring"
    memoryScope.text = "whole process"
    result.text = "Measuring · cycle 0 of \(count)"
    Task { @MainActor [weak self] in
      guard let self else { return }
      let cycles = await runner.run(cycles: count) { [weak self] index in
        self?.result.text = "Measuring · cycle \(index) of \(count)"
      }
      controls.isUserInteractionEnabled = true
      guard let cycles, cycles.count == count, let last = cycles.last else {
        result.text = "Run discarded: a host did not reach live within 10 s."
        memoryValue.text = "No data yet"
        return
      }
      let footprints = cycles.map { Double($0.footprintBytes) }
      let early = MemoryMath.slopeKBPerCycle(footprintsBytes: footprints, first: 5, last: 20)
      let late = MemoryMath.slopeKBPerCycle(footprintsBytes: footprints, first: 21, last: count)
      let mb = { (cycle: Int) in Format.oneDecimal(MemoryMath.megabytes(footprints[cycle - 1])) }
      memoryValue.text = mb(count)
      memoryScope.text = "after cycle \(count), whole process"
      reachableValue.text = String(last.reachableHosts)
      reachable.isHidden = false
      result.text = """
        Long check, \(count) cycles (not kept for the chart)
        Slope across cycles 5 to 20: \(early.map(Format.oneDecimal) ?? "–") KB per cycle · \
        21 to \(count): \(late.map(Format.oneDecimal) ?? "–") KB per cycle (least squares)
        Footprint after cycle 1: \(mb(1)) MB · 5: \(mb(5)) MB · 20: \(mb(20)) MB · \(count): \(mb(count)) MB
        Hosts live after the last cycle: \(last.liveHosts) · host objects still reachable: \(last.reachableHosts)
        """
    }
  }
}
