"use client";
import { useEffect, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/app/Components/ui/avatar";
import { Button } from "@/app/Components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, } from "@/app/Components/ui/dropdown-menu";
import { LogOut, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, } from "@/app/Components/ui/alert-dialog";
import { toast } from "sonner";
import { useAppStore } from "@/app/lib/store/useAppStore";

export function UserNav() {
    const router = useRouter();
    const { profile: user, isLoading: loading } = useAppStore();
    const [showLogoutDialog, setShowLogoutDialog] = useState(false);
    const [avatarSrc, setAvatarSrc] = useState("");

    useEffect(() => {
        if (user) {
            setAvatarSrc(user?.avatarUrl || "");
        }
    }, [user]);

    useEffect(() => {
        const handleProfileUpdate = (e) => {
            setAvatarSrc(e.detail?.avatarUrl || "");
        };
        window.addEventListener("user-profile-updated", handleProfileUpdate);
        return () => window.removeEventListener("user-profile-updated", handleProfileUpdate);
    }, []);
    const handleLogout = async () => {
        try {
            await fetch("/api/auth/logout", { method: "POST" });
            toast.success("Logged out successfully");
            window.location.href = "/login";
        }
        catch (error) {
            console.error("Logout failed", error);
            toast.error("Logout failed");
        }
    };
    const initials = user?.name
        ? user.name
            .split(" ")
            .map((n) => n[0])
            .join("")
            .toUpperCase()
            .substring(0, 2)
        : "U";
    if (loading)
        return <div className="p-4 text-sm text-muted-foreground">Loading...</div>;
    return (<div className="flex items-center gap-1 md:gap-3">
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-12 w-auto justify-start gap-3 px-2 py-2">
                    <Avatar className="h-9 w-9 border border-border">
                        <AvatarImage src={avatarSrc} alt={user?.name} className="object-cover" onError={() => setAvatarSrc("")} />
                        <AvatarFallback className="bg-accent text-primary font-semibold text-xs">{initials}</AvatarFallback>
                    </Avatar>
                    <div className="flex flex-col items-start text-left">
                        <p className="text-sm font-semibold text-foreground truncate">{user?.name || "User"}</p>
                        <p className="text-xs text-muted-foreground truncate">{user?.role?.name || "Guest"}</p>
                    </div>
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-72 p-0" align="end">
                <div className="p-4 bg-muted/40 border-b border-border rounded-t-lg">
                    <div className="flex items-center gap-3">
                        <Avatar className="h-10 w-10 border border-border">
                            <AvatarImage src={avatarSrc} alt={user?.name} className="object-cover" onError={() => setAvatarSrc("")} />
                            <AvatarFallback className="bg-accent text-primary font-semibold">{initials}</AvatarFallback>
                        </Avatar>
                        <div className="flex flex-col space-y-0.5 min-w-0">
                            <p className="text-sm font-semibold text-foreground leading-none truncate">{user?.name}</p>
                            <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                        </div>
                    </div>
                </div>
                <div className="p-2">
                    <DropdownMenuGroup>
                        <DropdownMenuItem asChild>
                            <Link href="/profile" className="cursor-pointer w-full">
                                <User className="h-4 w-4" />
                                <span>My Profile</span>
                            </Link>
                        </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={(e) => {
                        e.preventDefault();
                        setShowLogoutDialog(true);
                    }} className="cursor-pointer w-full">
                        <LogOut className="h-4 w-4" />
                        <span>Sign Out</span>
                    </DropdownMenuItem>
                </div>
            </DropdownMenuContent>
        </DropdownMenu>

        <AlertDialog open={showLogoutDialog} onOpenChange={setShowLogoutDialog}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>Sign Out</AlertDialogTitle>
                    <AlertDialogDescription>
                        Are you sure you want to sign out of the system?
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={handleLogout} variant="destructive">
                        Sign Out
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    </div>);
}
