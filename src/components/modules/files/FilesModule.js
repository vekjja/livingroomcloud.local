import React from "react";
import Module from "../Module";
import FileBrowser from "./FileBrowser";

/** The Files window: the file browser for the device's disks. */
export default function FilesModule({ module, deviceOnline }) {
  return (
    <Module module={module} online={deviceOnline}>
      <FileBrowser deviceOnline={deviceOnline} />
    </Module>
  );
}
