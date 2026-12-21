import { Navigate, Route, Routes } from "react-router-dom";
import { PageLayout } from "@workspace/ui";
import { HomePage } from "./pages/HomePage";
import { starterHomePath } from "./paths";

/**
 * Tool UI. Has no Router of its own: the hub mounts it at `/<tool-id>/*`
 * (apps/hub/src/App.tsx), and main.tsx mounts it the same way for standalone dev.
 */
export default function App() {
  return (
    <PageLayout
      toolName="Starter Tool"
      toolDescription="Template for new tools hosted inside the hub"
      toolNameHe="כלי לדוגמה"
      toolDescriptionHe="תבנית לכלים חדשים שמתארחים בתוך הרכזת"
    >
      <Routes>
        <Route index element={<HomePage />} />
        <Route path="*" element={<Navigate to={starterHomePath()} replace />} />
      </Routes>
    </PageLayout>
  );
}
