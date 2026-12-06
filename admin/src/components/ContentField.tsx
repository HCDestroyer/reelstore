import { Input, Label, TextField } from "@heroui/react";
import type { Media, Sponsor, ZoneContent } from "../types";
import { ContentPickerField } from "./ContentPicker";

interface Props {
  role: "image" | "video" | "text";
  label: string;
  value: ZoneContent;
  onChange: (value: ZoneContent) => void;
  media: readonly Media[];
  sponsors: readonly Sponsor[];
}

/** What goes in a zone: an image or logo (a sponsor's or a file's), a video, or a text. */
export function ContentField({ role, label, value, onChange, media, sponsors }: Props) {
  if (role === "text") {
    return (
      <TextField value={value?.type === "text" ? value.text : ""} onChange={(text) => onChange({ type: "text", text })}>
        <Label>{label}</Label>
        <Input maxLength={500} />
      </TextField>
    );
  }
  return <ContentPickerField role={role} label={label} value={value} onChange={onChange} media={media} sponsors={sponsors} />;
}
