"""Exercise the signed debug APK through the Android accessibility tree."""
import os
import re
import subprocess
import time
from xml.etree import ElementTree

PACKAGE = "com.iraniyaragh.app.debug"
SERIAL = os.environ.get("ANDROID_SERIAL")
ADB = ["adb"] + (["-s", SERIAL] if SERIAL else [])
DUMP = "/data/local/tmp/iy-smoke.xml"


def adb(*args):
    return subprocess.check_output(ADB + list(args), timeout=40, text=True)


def wait_for(label, timeout=70):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        adb("shell", "rm", "-f", DUMP)
        result = adb("shell", "uiautomator", "dump", DUMP)
        if DUMP in result:
            tree = ElementTree.fromstring(adb("exec-out", "cat", DUMP))
            for node in tree.iter("node"):
                if node.get("text") == "Android App Compatibility":
                    raise RuntimeError("Native library compatibility warning")
                if node.get("package") == PACKAGE and node.get("text") == label:
                    return node
        time.sleep(0.5)
    raise TimeoutError("Missing Compose label " + label)


def open_shop():
    try:
        item = wait_for("فروشگاه", timeout=15)
        left, top, right, bottom = map(int, re.findall(r"\d+", item.attrib["bounds"]))
        x, y = (left + right) // 2, (top + bottom) // 2
    except (TimeoutError, KeyError, ValueError):
        # ARTEMIS Medium_Phone 1080 × 2400, portrait RTL. Never tap another app.
        wait_for("ایرانی یراق")
        size = adb("shell", "wm", "size").strip().split()[-1]
        width, height = map(int, size.split("x"))
        if width >= height:
            raise RuntimeError("Expected a portrait emulator")
        x, y = round(width * 759 / 1080), round(height * 2274 / 2400)
    adb("shell", "input", "tap", str(x), str(y))
    wait_for("فروشگاه تخصصی یراق‌آلات")


def check_signed_out_return(cold):
    # Debug has a separate package and signer. Target the activity explicitly
    # to exercise intent handling without overriding Android link verification.
    fixture = "fixture-cold" if cold else "fixture-warm"
    args = ["shell", "am", "start", "-W"]
    if cold:
        args.append("-S")
    result = adb(*args, "-n", PACKAGE + "/com.agon.app.MainActivity",
                 "-a", "android.intent.action.VIEW",
                 "-d", "https://iraniyaragh.com/app/payment-return?order=" + fixture)
    if "Status: ok" not in result:
        raise RuntimeError("Payment return did not reach MainActivity")
    wait_for("برای بررسی نتیجه پرداخت وارد همان حساب کاربری شوید.", timeout=20)
    print("Verified signed-out payment return", fixture)


if __name__ == "__main__":
    try:
        result = adb("shell", "am", "start", "-W", "-S", "-n", PACKAGE + "/com.agon.app.MainActivity")
        if "Status: ok" not in result:
            raise RuntimeError("MainActivity did not start")
        wait_for("ایرانی یراق")
        open_shop()
        print("Verified home and shop screen")
        check_signed_out_return(cold=False)
        check_signed_out_return(cold=True)
    finally:
        adb("shell", "rm", "-f", DUMP)
