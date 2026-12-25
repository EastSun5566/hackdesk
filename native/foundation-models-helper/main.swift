// HackDesk's on-device writing helper: Apple Foundation Models behind a small NDJSON interface.
//
//   hackdesk-foundation-models status   → one `status` line
//   hackdesk-foundation-models respond  → `delta` lines, then `done`
//       stdin: {"instructions":"…","prompt":"…"}, then end of input.
//
// Either command may end with one `error` line instead. The model runs on this Mac and is given no
// tools; nothing is written to disk or sent over the network.

import Foundation
import FoundationModels

// MARK: - Output

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
  FileHandle.standardOutput.write(data + Data([0x0A]))
}

func fail(_ code: String) -> Never {
  emit(["type": "error", "code": code])
  exit(1)
}

// MARK: - Errors

/// The code HackDesk turns into a sentence; Apple's own descriptions are written for a log.
func errorCode(_ error: any Error) -> String {
  guard let error = error as? LanguageModelSession.GenerationError else {
    // Foundation Models can throw LanguageModelError instead, which only the macOS 27 SDK declares.
    // Its cases are told apart by name so this builds, and works, with either SDK.
    switch Mirror(reflecting: error).children.first?.label {
    case "contextSizeExceeded": return "too-long"
    case "unsupportedLanguageOrLocale": return "unsupported-language"
    case "guardrailViolation", "refusal": return "refused"
    case "rateLimited": return "busy"
    case "timeout": return "timed-out"
    default: return "failed"
    }
  }
  switch error {
  case .exceededContextWindowSize: return "too-long"
  case .unsupportedLanguageOrLocale: return "unsupported-language"
  case .guardrailViolation, .refusal: return "refused"
  case .rateLimited, .concurrentRequests: return "busy"
  case .assetsUnavailable: return "not-ready"
  default: return "failed"
  }
}

// MARK: - Commands

func availability() -> String {
  switch SystemLanguageModel.default.availability {
  case .available: return "available"
  case .unavailable(.appleIntelligenceNotEnabled): return "not-enabled"
  case .unavailable(.deviceNotEligible): return "not-eligible"
  case .unavailable: return "not-ready"
  }
}

struct Request: Decodable {
  let instructions: String
  let prompt: String
}

/// Part of a character the model has not finished writing yet decodes as U+FFFD.
func withoutUnfinishedCharacter(_ text: String) -> String {
  var text = text
  while text.unicodeScalars.last == "\u{FFFD}" { text.unicodeScalars.removeLast() }
  return text
}

func respond() async {
  guard let input = try? FileHandle.standardInput.readToEnd(),
    let request = try? JSONDecoder().decode(Request.self, from: input)
  else { fail("bad-request") }
  let state = availability()
  guard state == "available" else { fail(state) }

  // The default guardrails refuse to rework text the user already wrote.
  let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
  let session = LanguageModelSession(model: model, instructions: request.instructions)
  var sent = ""
  var latest = ""
  do {
    // Each snapshot is the whole answer so far; HackDesk wants only what is new.
    for try await snapshot in session.streamResponse(to: request.prompt) {
      latest = snapshot.content
      let text = withoutUnfinishedCharacter(latest)
      // Compared as bytes: a new combining mark changes the last Character of what was sent.
      guard text.utf8.count > sent.utf8.count, text.utf8.starts(with: sent.utf8) else { continue }
      emit(["type": "delta", "text": String(decoding: text.utf8.dropFirst(sent.utf8.count), as: UTF8.self)])
      sent = text
    }
  } catch {
    fail(errorCode(error))
  }
  // The model went back on words already shown, so what HackDesk has is not the answer.
  guard sent.utf8.elementsEqual(withoutUnfinishedCharacter(latest).utf8) else { fail("revised") }
  emit(["type": "done"])
}

@main
struct FoundationModelsHelper {
  static func main() async {
    switch CommandLine.arguments.dropFirst().first {
    case "status": emit(["type": "status", "availability": availability()])
    case "respond": await respond()
    default: fail("usage")
    }
  }
}
