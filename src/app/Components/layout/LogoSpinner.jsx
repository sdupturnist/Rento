export function LogoSpinner({ className = "h-6 w-6" }) {
    return (
        <svg
            viewBox="0 0 283.46 283.46"
            xmlns="http://www.w3.org/2000/svg"
            className={`animate-spin text-slate-900 dark:text-white ${className}`}
        >
            <path
                fill="currentColor"
                d="M134.97,14.77v43.62h-3.36c-100.82,14.74-97.16,155.41,3.36,168.35v41.99c-97-2.91-152.93-107.41-105.02-192.01C50.43,40.54,92.63,13.65,134.97,14.77Z"
            />
            <path
                fill="#f8b318"
                d="M148.5,14.77v43.62s3.36.01,3.36.01c100.82,14.73,97.16,155.4-3.36,168.34v41.99c97-2.91,152.93-107.41,105.02-192.01-20.49-36.18-62.68-63.07-105.02-61.95Z"
            />
        </svg>
    );
}
