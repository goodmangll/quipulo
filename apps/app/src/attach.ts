/**
 * File picker entry for "add image / add attachment" — three sources, one output shape.
 *
 * Output is always `{ uri, name }`: that's all `AssetUploader` needs (the App uploads via stream; see
 * `assetUploader.ts`). **Cancel returns null**, not an exception — tapping "Cancel" in the system picker is normal,
 * and shouldn't show an error.
 *
 * Permissions: camera/library permission requests happen here (not in the UI) — one place for "asking permission",
 * and the UI only cares whether it got a file or not.
 */

import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";

export interface PickedFile {
    /** Local file URI (`file://…`) */
    uri: string;
    /** Display file name (determines the extension saved in SiYuan) */
    name: string;
}

/** Pick one image from the library */
export async function pickImageFromLibrary(): Promise<PickedFile | null> {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
        throw new Error("没有相册权限（到系统设置里允许即可）");
    }
    const r = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 1,
        // Allow multiple selection? This round takes one — multi-select (queued uploads + per-block insert) comes later
        allowsMultipleSelection: false,
    });
    if (r.canceled || !r.assets?.length) {
        return null;
    }
    const a = r.assets[0];
    return { uri: a.uri, name: a.fileName || `photo-${Date.now()}.jpg` };
}

/** Take a photo */
export async function pickImageFromCamera(): Promise<PickedFile | null> {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
        throw new Error("没有相机权限（到系统设置里允许即可）");
    }
    const r = await ImagePicker.launchCameraAsync({ quality: 1 });
    if (r.canceled || !r.assets?.length) {
        return null;
    }
    const a = r.assets[0];
    return { uri: a.uri, name: a.fileName || `photo-${Date.now()}.jpg` };
}

/** Pick any file */
export async function pickAnyFile(): Promise<PickedFile | null> {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.length) {
        return null;
    }
    const a = r.assets[0];
    return { uri: a.uri, name: a.name || `file-${Date.now()}` };
}

/** Decide by extension whether to insert as image or attachment (different body syntax in SiYuan) */
export function isImageName(name: string): boolean {
    return /\.(?:png|jpe?g|gif|webp|heic|bmp)$/i.test(name);
}
