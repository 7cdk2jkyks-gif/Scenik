"""Exercise the installed provider's storage/lifetime methods with synthetic credentials only."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
source = (root / 'node_modules/@capgo/capacitor-social-login/ios/Sources/SocialLoginPlugin/AppleProvider.swift').read_text()
methods = source.split('    func persistState(')[1].split('    func login(')[0]
methods = ('    func persistState(' + methods).replace('UserDefaults.standard', 'defaults')
with tempfile.TemporaryDirectory(prefix='scenik-apple-storage-') as temporary:
    folder = Path(temporary)
    swift = '''import Foundation
struct AppleProviderResponse { let idToken: String }
final class Probe {
 let defaults = UserDefaults(suiteName: "ScenikAppleSecuritySyntheticTest")!
 let SHARED_PREFERENCE_NAME = "AppleProviderSharedPrefs_0eda2642"
 var idToken: String?
 var refreshToken: String?
 var accessToken: String?
 var completion: ((Result<AppleProviderResponse, Error>) -> Void)?
''' + methods + '''
 func verify() throws {
  defer { defaults.removePersistentDomain(forName: "ScenikAppleSecuritySyntheticTest") }
  defaults.set("SYNTHETIC_LEGACY_TOKEN", forKey: SHARED_PREFERENCE_NAME)
  try retrieveState()
  precondition(defaults.object(forKey: SHARED_PREFERENCE_NAME) == nil)
  try persistState(idToken: "SYNTHETIC_ID", refreshToken: "SYNTHETIC_REFRESH", accessToken: "SYNTHETIC_ACCESS")
  precondition(defaults.object(forKey: SHARED_PREFERENCE_NAME) == nil)
  precondition(idToken == nil && refreshToken == nil && accessToken == nil)
  var count = 0
  completion = { result in
   precondition(self.completion == nil)
   if case .success(let response) = result { precondition(response.idToken == "SYNTHETIC_RESULT") }
   count += 1
  }
  finish(.success(AppleProviderResponse(idToken: "SYNTHETIC_RESULT")))
  precondition(count == 1 && completion == nil)
  completion = { result in
   if case .failure = result { count += 1 }
  }
  finish(.failure(NSError(domain: "Synthetic", code: 1)))
  precondition(count == 2 && completion == nil)
  print("APPLE_STORAGE_AND_COMPLETION_LIFETIME_PASS")
 }
}
try Probe().verify()
'''
    (folder / 'main.swift').write_text(swift)
    subprocess.run(['swiftc', str(folder / 'main.swift'), '-o', str(folder / 'probe')], check=True)
    subprocess.run([str(folder / 'probe')], check=True)
