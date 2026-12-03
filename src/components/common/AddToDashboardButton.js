import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import IButton from "./IButton";

export default function AddToDashboardButton({ onClick }) {
  return (
    <IButton
      Icon={DashboardOutlinedIcon}
      onClick={onClick}
      tooltip="Add to dashboard"
      sx={{ color: "primary.main", "& .MuiSvgIcon-root": { fontSize: 20 } }}
    />
  );
}
