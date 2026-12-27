"""Signering för TestFlight via App Store Connects API. Körs av .github/workflows/ios.yml.

  signera.py id        lägger till widgetens app-ID om det saknas
  signera.py forbered  skapar ett tillfälligt certifikat och en profil för varje app-ID, och skriver export.plist
  signera.py vanta N   väntar tills Apple har behandlat bygge N
  signera.py stada     tar bort dem igen (påverkar inte versioner som redan är uppladdade)

KEY, ISSUER och RUNNER_TEMP ska finnas i miljön, och nyckeln i $RUNNER_TEMP/key.p8. Inget hemligt skrivs ut.
"""
import base64, json, os, pathlib, plistlib, re, secrets, ssl, subprocess, sys, time, urllib.error, urllib.request
import certifi, jwt

T = pathlib.Path(os.environ["RUNNER_TEMP"])
TEAM, APP, WIDGET, GROUP = "J8CY8L6H6R", "nu.elladda.app", "nu.elladda.app.widget", "group.nu.elladda.app"
STATE = T / "signering.json"
CTX = ssl.create_default_context(cafile=certifi.where())


def api(method, path, body=None):
    now = int(time.time())
    token = jwt.encode({"iss": os.environ["ISSUER"].strip(), "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1"},
                       (T / "key.p8").read_text(), algorithm="ES256", headers={"kid": os.environ["KEY"].strip()})
    req = urllib.request.Request("https://api.appstoreconnect.apple.com/v1/" + path, method=method,
                                 data=json.dumps({"data": body}).encode() if body else None,
                                 headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, context=CTX) as r:
            raw = r.read()
            return json.loads(raw)["data"] if raw else None
    except urllib.error.HTTPError as e:
        try:
            d = json.load(e)["errors"][0]
        except Exception:
            d = {}
        sys.exit("::error::%s %s: HTTP %d %s %s" % (method, path.split("?")[0], e.code, d.get("code", ""), d.get("detail", "")))


def app_ids():
    return {b["attributes"]["identifier"]: b["id"] for b in api("GET", "bundleIds?limit=200")}


def id_():
    ids = app_ids()
    if WIDGET not in ids:
        new = api("POST", "bundleIds", {"type": "bundleIds", "attributes": {"identifier": WIDGET, "name": "Elladda widget", "platform": "IOS"}})
        api("POST", "bundleIdCapabilities", {"type": "bundleIdCapabilities", "attributes": {"capabilityType": "APP_GROUPS"},
                                             "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": new["id"]}}}})
        print("::notice::Lade till app-ID för widgeten")
    print("::notice::App-ID:n: " + ", ".join(sorted(app_ids())))


def run(*cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode:
        sys.exit("::error::%s %s: %s" % (cmd[0], cmd[1], p.stderr.strip()[-300:]))
    return p.stdout


def forbered():
    ids, state, pw = app_ids(), {"profiles": []}, secrets.token_hex(16)
    ssl_ = "/usr/bin/openssl"
    run(ssl_, "req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", str(T / "dist.key"), "-out", str(T / "dist.csr"), "-subj", "/CN=Elladda/O=Elladda/C=SE")
    cert = api("POST", "certificates", {"type": "certificates", "attributes": {"certificateType": "DISTRIBUTION", "csrContent": (T / "dist.csr").read_text()}})
    state["cert"] = cert["id"]
    STATE.write_text(json.dumps(state))
    (T / "dist.cer").write_bytes(base64.b64decode(cert["attributes"]["certificateContent"]))
    run(ssl_, "x509", "-inform", "DER", "-in", str(T / "dist.cer"), "-out", str(T / "dist.pem"))
    run(ssl_, "pkcs12", "-export", "-inkey", str(T / "dist.key"), "-in", str(T / "dist.pem"), "-out", str(T / "dist.p12"), "-passout", "pass:" + pw)
    chain = str(T / "elladda.keychain-db")
    run("security", "create-keychain", "-p", pw, chain)
    run("security", "set-keychain-settings", "-lut", "3600", chain)
    run("security", "unlock-keychain", "-p", pw, chain)
    run("security", "import", str(T / "dist.p12"), "-k", chain, "-P", pw, "-T", "/usr/bin/codesign", "-T", "/usr/bin/security")
    run("security", "set-key-partition-list", "-S", "apple-tool:,apple:,codesign:", "-s", "-k", pw, chain)
    old = [x.strip().strip('"') for x in run("security", "list-keychains", "-d", "user").splitlines()]
    run("security", "list-keychains", "-d", "user", "-s", chain, *old)
    names, missing = {}, []
    for bundle in (APP, WIDGET):
        name = "Elladda %s %d" % (bundle.rsplit(".", 1)[-1], time.time())
        p = api("POST", "profiles", {"type": "profiles", "attributes": {"name": name, "profileType": "IOS_APP_STORE"},
                                     "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": ids[bundle]}},
                                                       "certificates": {"data": [{"type": "certificates", "id": cert["id"]}]}}})
        state["profiles"].append(p["id"])
        STATE.write_text(json.dumps(state))
        raw = base64.b64decode(p["attributes"]["profileContent"])
        info = plistlib.loads(re.search(rb"<\?xml.*?</plist>", raw, re.S).group(0))
        if GROUP not in info["Entitlements"].get("com.apple.security.application-groups", []):
            missing.append(bundle)
        for d in ("Library/Developer/Xcode/UserData/Provisioning Profiles", "Library/MobileDevice/Provisioning Profiles"):
            d = pathlib.Path.home() / d
            d.mkdir(parents=True, exist_ok=True)
            (d / (info["UUID"] + ".mobileprovision")).write_bytes(raw)
        names[bundle] = name
    if missing:
        sys.exit("::error::Gruppen %s är inte vald för: %s" % (GROUP, ", ".join(missing)))
    (T / "export.plist").write_bytes(plistlib.dumps({"method": "app-store-connect", "destination": "export", "teamID": TEAM, "signingStyle": "manual",
                                                     "signingCertificate": "Apple Distribution", "provisioningProfiles": names, "manageAppVersionAndBuildNumber": False}))
    print("::notice::Certifikat och profiler är klara")


def vanta():
    app = api("GET", "apps?filter[bundleId]=" + APP)[0]["id"]
    for _ in range(80):
        b = api("GET", "builds?filter[app]=%s&filter[version]=%s" % (app, sys.argv[2]))
        state = b[0]["attributes"]["processingState"] if b else "syns inte än"
        if state not in ("PROCESSING", "syns inte än"):
            sys.exit(print("::%s::Bygge %s hos Apple: %s" % ("notice" if state == "VALID" else "error", sys.argv[2], state)) or state != "VALID")
        time.sleep(30)
    sys.exit("::warning::Apple är inte klara än: " + state)


def stada():
    if STATE.exists():
        s = json.loads(STATE.read_text())
        for p in s["profiles"]:
            api("DELETE", "profiles/" + p)
        api("DELETE", "certificates/" + s["cert"])
        print("Tog bort certifikatet och profilerna")
    for f in ("dist.key", "dist.p12", "signering.json", "key.p8"):
        (T / f).unlink(missing_ok=True)


{"id": id_, "forbered": forbered, "stada": stada, "vanta": vanta}[sys.argv[1]]()
