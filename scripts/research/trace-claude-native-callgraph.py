#!/usr/bin/env python3
"""
Read-only x86-64 PE64 call-graph & Win32/WinRT API cross-reference tracer for
`claude-native-binding.node`.

Parses `.pdata` RUNTIME_FUNCTION unwind tables, IAT slots, and scans `.text` for:
- `FF 15 / FF 25 disp32` (RIP-relative indirect CALL/JMP to Win32 IAT)
- `48/4C 8D modrm disp32` (RIP-relative LEA referencing `.rdata` ASCII/UTF-16LE strings)

Maps every critical Win32/COM/WinRT API (`LockSetForegroundWindow`, `SetWinEventHook`,
`SetWindowsHookExW`, `PrintWindow`, `UpdateLayeredWindow`, `GetMenu`, `DwmSetWindowAttribute`,
`WindowFromPhysicalPoint`, `GetCurrentInputMessageSource`, `AttachThreadInput`, `RegisterHotKey`,
`SHGetKnownFolderItem`, `RoGetActivationFactory`, etc.) to its exact worker function(s).
"""
import bisect
import glob
import os
import re
import struct
import sys


def find_native_node():
    candidates = sorted(
        glob.glob(
            r"C:\Program Files\WindowsApps\Claude_*\app\resources\app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node"
        ),
        reverse=True,
    )
    if not candidates:
        raise FileNotFoundError("claude-native-binding.node not found")
    return candidates[0]


def main():
    bin_path = sys.argv[1] if len(sys.argv) > 1 else find_native_node()
    with open(bin_path, "rb") as f:
        data = f.read()

    e_lfanew = struct.unpack_from("<I", data, 0x3C)[0]
    _, num_sections, _, _, _, opt_size, _ = struct.unpack_from("<HHIIIHH", data, e_lfanew + 4)
    opt_off = e_lfanew + 24
    dd_off = opt_off + 112
    dirs = [struct.unpack_from("<II", data, dd_off + i * 8) for i in range(16)]
    sec_off = opt_off + opt_size
    sections = []
    for i in range(num_sections):
        off = sec_off + i * 40
        name = data[off : off + 8].rstrip(b"\x00").decode("latin1")
        vsize, va, raw_size, raw_ptr = struct.unpack_from("<IIII", data, off + 8)
        sections.append({"name": name, "va": va, "vsize": vsize, "raw_ptr": raw_ptr, "raw_size": raw_size})

    def rva_to_off(rva):
        for s in sections:
            if s["va"] <= rva < s["va"] + max(s["vsize"], s["raw_size"]):
                return s["raw_ptr"] + (rva - s["va"])
        return None

    def read_cstr(rva):
        off = rva_to_off(rva)
        if off is None:
            return ""
        end = data.find(b"\x00", off)
        return data[off:end].decode("latin1", errors="replace")

    # Build IAT map: RVA -> DLL!Func
    iat_map = {}
    imp_rva, _ = dirs[1]
    off = rva_to_off(imp_rva)
    while True:
        orig_first, _, _, name_rva, first_thunk = struct.unpack_from("<IIIII", data, off)
        if name_rva == 0:
            break
        dll = read_cstr(name_rva)
        toff = rva_to_off(orig_first if orig_first else first_thunk)
        idx = 0
        while toff is not None:
            val = struct.unpack_from("<Q", data, toff)[0]
            if val == 0:
                break
            if val & (1 << 63):
                fname = f"Ordinal#{val & 0xFFFF}"
            else:
                hoff = rva_to_off(val & 0x7FFFFFFF)
                end = data.find(b"\x00", hoff + 2)
                fname = data[hoff + 2 : end].decode("latin1", errors="replace")
            iat_map[first_thunk + idx * 8] = f"{dll}!{fname}"
            toff += 8
            idx += 1
        off += 20

    # Parse .pdata RUNTIME_FUNCTION table
    pdata = next(s for s in sections if s["name"] == ".pdata")
    funcs = []
    for i in range(0, pdata["raw_size"], 12):
        b, e, _ = struct.unpack_from("<III", data, pdata["raw_ptr"] + i)
        if b == 0:
            break
        funcs.append((b, e))
    funcs.sort()
    func_starts = [f[0] for f in funcs]

    def find_func(rva):
        idx = bisect.bisect_right(func_starts, rva) - 1
        if idx >= 0 and funcs[idx][0] <= rva < funcs[idx][1]:
            return funcs[idx]
        return None

    text = next(s for s in sections if s["name"] == ".text")
    rdata = next(s for s in sections if s["name"] == ".rdata")
    text_bytes = data[text["raw_ptr"] : text["raw_ptr"] + text["raw_size"]]
    rdata_bytes = data[rdata["raw_ptr"] : rdata["raw_ptr"] + rdata["raw_size"]]
    text_va, rdata_va = text["va"], rdata["va"]

    target_apis = {
        "USER32.dll!LockSetForegroundWindow",
        "USER32.dll!SetWinEventHook",
        "USER32.dll!SetWindowsHookExW",
        "USER32.dll!PrintWindow",
        "USER32.dll!UpdateLayeredWindow",
        "USER32.dll!GetMenu",
        "USER32.dll!SystemParametersInfoW",
        "USER32.dll!WindowFromPhysicalPoint",
        "USER32.dll!GetCurrentInputMessageSource",
        "USER32.dll!AttachThreadInput",
        "USER32.dll!RegisterHotKey",
        "dwmapi.dll!DwmSetWindowAttribute",
        "gdi32.dll!BitBlt",
        "shell32.dll!SHGetKnownFolderItem",
    }

    api_callers = {k: set() for k in target_apis}
    n = len(text_bytes)
    i = 0
    while i < n - 6:
        if text_bytes[i] == 0xFF and text_bytes[i + 1] in (0x15, 0x25):
            disp = struct.unpack_from("<i", text_bytes, i + 2)[0]
            api = iat_map.get((text_va + i + 6) + disp)
            if api in target_apis:
                fn = find_func(text_va + i)
                if fn:
                    api_callers[api].add(fn)
            i += 6
            continue
        i += 1

    def inspect_fn(fn):
        code = text_bytes[fn[0] - text_va : fn[1] - text_va]
        iats, strs = set(), set()
        j, m = 0, len(code)
        while j < m - 6:
            if code[j] == 0xFF and code[j + 1] in (0x15, 0x25):
                disp = struct.unpack_from("<i", code, j + 2)[0]
                tgt = (fn[0] + j + 6) + disp
                if tgt in iat_map and not iat_map[tgt].startswith("KERNEL32"):
                    iats.add(iat_map[tgt])
                j += 6
                continue
            if j < m - 7 and code[j] in (0x48, 0x4C) and code[j + 1] == 0x8D and (code[j + 2] & 0xC7) == 0x05:
                disp = struct.unpack_from("<i", code, j + 3)[0]
                tgt = (fn[0] + j + 7) + disp
                if rdata_va <= tgt < rdata_va + len(rdata_bytes):
                    chunk = rdata_bytes[tgt - rdata_va : tgt - rdata_va + 80]
                    ma = re.match(rb"[\x20-\x7e]{4,70}", chunk)
                    if ma:
                        s = ma.group(0).decode("ascii")
                        if not any(b in s for b in ("rustc", "pool-cargo", "Result::unwrap")):
                            strs.add(s)
            j += 1
        return sorted(iats), sorted(strs)

    for api in sorted(target_apis):
        callers = sorted(api_callers[api])
        print(f"\n=== {api} ({len(callers)} callers) ===")
        for fn in callers[:5]:
            iats, strs = inspect_fn(fn)
            print(f"  {hex(fn[0])} ({fn[1]-fn[0]}B): {', '.join(iats[:20])}")
            if strs:
                print(f"    Strings: {' | '.join(strs[:8])}")


if __name__ == "__main__":
    main()
