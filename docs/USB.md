# USB cable: one-time setup

On macOS there is nothing to set up. For all systems: use a cable for data, the port at the **bottom** of the console,
and keep **nx2upload Companion** open on the console. The cable works only while Companion is open.

Companion itself has to be put on the console once over Wi-Fi or with the SD card. Without it, nothing on the console
answers at the cable.

## Windows

Windows has no driver for this kind of device and needs to be told to use its own, WinUSB. You do this once.

**The easy way — the installer.** When you install nx2upload with the setup program (not the portable build),
Setup offers a page named *Transfer over a USB cable*. Choose **Next** there and it installs the WinUSB driver for the
console and adds nx2upload's certificate so Windows allows that driver; plug in the console afterwards and USB works.
Choose **Skip, use Wi-Fi only** if you do not need USB. Uninstalling nx2upload removes both again.

**By hand — Zadig.** If you used the portable build or skipped the step above:

1. Connect the cable and open nx2upload Companion on the console.
2. Download [Zadig](https://zadig.akeo.ie/) and start it. Choose **Options → List All Devices**.
3. In the list, choose the device with the USB ID **057E 3000**. Check the ID: changing the driver of another device can
   make that device stop working.
4. Choose **WinUSB** at the right of the arrow, then **Install Driver** or **Replace Driver**.
5. Close nx2upload and open it again.

## Linux

Linux lets only the administrator use the device until a rule allows it. Run this once, then connect the cable again:

```sh
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="057e", ATTR{idProduct}=="3000", MODE="0660", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/50-nx2upload.rules
sudo udevadm control --reload
```

## It does not connect

- Companion's Home page says **Connected via USB cable** when it works. Its Log page says more when it does not.
- Companion does not notice the cable: try another cable. Many only charge.
- Close other programs that use the console's USB port, such as s2xfer's client or Android File Transfer.
- Starting another app or a game on the console closes Companion, and with it the connection.

## Who can use it

While Companion is open, a computer at the cable gets the same access as one that is paired over Wi-Fi: the whole SD
card and everything else nx2upload can do. Do not connect the console to a computer that you do not trust while
Companion is open.
