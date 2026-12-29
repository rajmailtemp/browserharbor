// A small app for trying out iPhone sessions. It writes everything that happens to its log.
import CoreLocation
import os
import UIKit

let log = Logger(subsystem: "org.browserharbor.demo", category: "DemoHarbour")

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private let harbour = HarbourController()

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = harbour
        window.makeKeyAndVisible()
        self.window = window
        print("printed by the demo")
        log.info("started")
        options.urlContexts.forEach { harbour.open($0.url) }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        contexts.forEach { harbour.open($0.url) }
    }
}

final class HarbourController: UIViewController, CLLocationManagerDelegate {
    private var clicks = 0
    private let link = UILabel()
    private let name = UITextField()
    private let locations = CLLocationManager()
    private var places: [(String, UIView)] = []
    private var reported = ""

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        link.text = "No link opened yet"
        name.placeholder = "Name"
        name.borderStyle = .roundedRect
        name.autocorrectionType = .no
        name.autocapitalizationType = .none
        name.addAction(UIAction { [weak self] _ in log.info("typed \(self?.name.text ?? "", privacy: .public)") }, for: .editingChanged)
        name.addAction(UIAction { _ in log.info("name focused") }, for: .editingDidBegin)
        let count = button("Clicked 0 times") { [weak self] sender in
            guard let self else { return }
            clicks += 1
            sender.setTitle("Clicked \(clicks) times", for: .normal)
            view.backgroundColor = clicks % 2 == 1 ? UIColor(red: 0.12, green: 0.37, blue: 0.67, alpha: 1) : .white
            log.info("clicked \(self.clicks, privacy: .public)")
        }
        let error = button("Write an error") { _ in log.error("The crane is stuck") }
        let location = button("Show location") { [weak self] _ in
            self?.locations.requestWhenInUseAuthorization()
            self?.locations.startUpdatingLocation()
        }
        let crash = button("Crash") { _ in fatalError("the crane fell over") }
        locations.delegate = self
        places = [("count", count), ("name", name), ("error", error), ("location", location), ("crash", crash)]

        let stack = UIStackView(arrangedSubviews: [link] + places.map(\.1))
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
        ])
    }

    private func button(_ title: String, action: @escaping (UIButton) -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.backgroundColor = .systemGray5
        button.addAction(UIAction { action($0.sender as! UIButton) }, for: .touchUpInside)
        return button
    }

    /// Tells where everything is, so a test can tap it.
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let size = view.bounds.size
        let list = places.map { id, item -> String in
            let centre = item.convert(CGPoint(x: item.bounds.midX, y: item.bounds.midY), to: view)
            return "\(id)=\(Int(centre.x)),\(Int(centre.y))"
        }
        let text = "places \(Int(size.width)),\(Int(size.height)) \(list.joined(separator: " "))"
        guard text != reported, places[0].1.bounds.width > 0 else { return }
        reported = text
        log.info("\(text, privacy: .public)")
    }

    func open(_ url: URL) {
        link.text = url.absoluteString
        log.info("link \(url.absoluteString, privacy: .public)")
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations found: [CLLocation]) {
        guard let place = found.last?.coordinate else { return }
        log.info("location \(String(format: "%.2f,%.2f", place.latitude, place.longitude), privacy: .public)")
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { log.info("no location yet") }
}
