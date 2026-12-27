import { File, FileArchive, FileCode2, FileImage, FileText } from "lucide-react";

import { artifactIconKind } from "@/lib/artifacts";

export function ArtifactKindIcon({
  contentType,
  filename,
  className = "h-4 w-4",
}: {
  contentType: string;
  filename: string;
  className?: string;
}) {
  switch (artifactIconKind(contentType, filename)) {
    case "markdown":
    case "text":
      return <FileText className={className} aria-hidden />;
    case "json":
    case "code":
      return <FileCode2 className={className} aria-hidden />;
    case "image":
      return <FileImage className={className} aria-hidden />;
    case "archive":
      return <FileArchive className={className} aria-hidden />;
    default:
      return <File className={className} aria-hidden />;
  }
}
