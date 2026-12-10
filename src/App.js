// OLD: import React, { useState, useEffect, useCallback } from 'react';
// NEW: also imports useRef (used to block double-submits).
import React, { useState, useEffect, useCallback, useRef } from 'react';
import './App.css';

// Truck and Driver data
const TRUCKS = [
  'Green Semi',
  'Dump Truck (2525)',
  'Front Loading (2006)',
  '2500',
  '2502',
  '2503',
  '2504',
  '2507'
];

const DRIVERS = [
  'Basil',
  'Brent',
  'Calvin',
  'Derik',
  'Drew',
  'Matt',
  'Nic',
  'Jerron',
  'Test',
  'Other'
];

const BATCH_MANAGERS = [
  'Batch Manager',
  'Supervisor'
];

const STATES = ['Nebraska', 'Kansas'];

// -------------------------------------------------------
// NEW (Dec 2026): Supervisor PIN.
// OLD: No password — anyone with the link could pick "Batch Manager" and edit entries.
// NEW: Batch managers enter a PIN at login. It is kept for this browser tab only
//      (sessionStorage) and sent with every supervisor request in the
//      `x-supervisor-pin` header; the server checks it against SUPERVISOR_PIN in Vercel.
// APP STORE NOTE: The native app should swap this for real per-person logins.
// -------------------------------------------------------
const PIN_STORAGE_KEY = 'mci_supervisor_pin';
const readSupervisorPin = () => {
  try { return sessionStorage.getItem(PIN_STORAGE_KEY) || ''; } catch (e) { return ''; }
};
const saveSupervisorPin = (pin) => {
  try {
    if (pin) sessionStorage.setItem(PIN_STORAGE_KEY, pin);
    else sessionStorage.removeItem(PIN_STORAGE_KEY);
  } catch (e) { /* private mode — PIN just won't persist across reloads */ }
};
// fetch() for supervisor-only endpoints: adds the PIN header.
const supFetch = (url, options = {}) => fetch(url, {
  ...options,
  headers: { ...(options.headers || {}), 'x-supervisor-pin': readSupervisorPin() }
});

// NEW (Dec 2026): Shrinks a receipt photo before upload.
// OLD: The full-size photo (often 3-5 MB) was read into memory and never sent.
// NEW: Resized to at most 1600 px and saved as JPEG (~200-400 KB) so it fits
//      within Vercel's request size limit and uploads quickly on a phone signal.
const compressImage = (file, maxSize = 1600, quality = 0.7) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Could not read photo'));
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => reject(new Error('Could not open photo'));
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

// NEW (Dec 2026): Shown when a submit is attempted with no signal.
// OLD: The banner said "Changes will sync when back online", but nothing ever synced,
//      so entries made offline were lost while drivers thought they were saved.
const OFFLINE_MESSAGE = '📵 No signal — nothing was saved. Try again when you have service.';

function App() {
  // Helper functions for Central Time (America/Chicago)
  const getCentralDateString = () => {
    const centralDate = new Date().toLocaleString('en-US', { 
      timeZone: 'America/Chicago',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    // Convert from MM/DD/YYYY to YYYY-MM-DD
    const [month, day, year] = centralDate.split('/');
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  };
  
  const getCentralISOString = () => {
    // Get current time in Central timezone
    const centralDateStr = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' });
    const centralDate = new Date(centralDateStr);
    return centralDate.toISOString();
  };
  
  const formatCentralTime = (isoString) => {
    if (!isoString) return '';
    const date = new Date(isoString);
    return date.toLocaleTimeString('en-US', { 
      timeZone: 'America/Chicago',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  };
  
  // Authentication state
  const [currentDriver, setCurrentDriver] = useState('');
  const [customDriverName, setCustomDriverName] = useState('');
  // NEW (Dec 2026): supervisor PIN typed on the login screen, and any login error.
  const [pinInput, setPinInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isBatchManager, setIsBatchManager] = useState(false);
  
  // Selection state
  const [selectedTruck, setSelectedTruck] = useState('');
  const [trackingMode, setTrackingMode] = useState(null); // 'mileage', 'fuel', or 'daily-report'
  
  // Animation state
  const [animationClass, setAnimationClass] = useState('');
  
  // Mileage form state
  const [mileageData, setMileageData] = useState(() => ({
    date: (() => {
      const centralDate = new Date().toLocaleString('en-US', { 
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      const [month, day, year] = centralDate.split('/');
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    })(),
    state: 'Nebraska',
    mileageStart: '',
    mileageEnd: ''
  }));
  
  // Incomplete entry state
  const [incompleteEntry, setIncompleteEntry] = useState(null);
  const [checkingIncomplete, setCheckingIncomplete] = useState(false);
  
  // Cross state line state
  const [showCrossStateModal, setShowCrossStateModal] = useState(false);
  const [crossStateMileage, setCrossStateMileage] = useState('');
  const [newState, setNewState] = useState('Kansas');
  
  // GPS detection state
  const [gpsPermission, setGpsPermission] = useState(null); // null, 'granted', 'denied'
  const [detectedStateCrossing, setDetectedStateCrossing] = useState(false);
  const [checkingLocation, setCheckingLocation] = useState(false);
  
  // Fuel form state
  const [fuelData, setFuelData] = useState(() => ({
    date: (() => {
      const centralDate = new Date().toLocaleString('en-US', { 
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      const [month, day, year] = centralDate.split('/');
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    })(),
    state: 'Nebraska',
    gallons: '',
    cost: '',
    location: '',
    // NEW: Odometer reading at time of fueling
    // OLD: Did not exist — drivers had to recall starting mileage manually
    // NEW: Pre-populated from active shift start or last completed shift end
    odometer: '',
    fuelPhoto: null
  }));
  
  // NEW: Tracks whether the current fuel stop is end-of-day or mid-shift.
  // null = question not yet answered, true = end of day, false = mid-shift
  // OLD: Did not exist — fuel always asked for odometer regardless of shift status
  // NEW: Controls which fields appear and where the app routes after submit
  const [fuelEndOfDay, setFuelEndOfDay] = useState(null);

  // Daily Report form state
  const [dailyReportData, setDailyReportData] = useState(() => ({
    name: '',
    date: (() => {
      const centralDate = new Date().toLocaleString('en-US', { 
        timeZone: 'America/Chicago',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      const [month, day, year] = centralDate.split('/');
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    })(),
    yardsOut: '',
    tripsOut: '',
    fuelReading: '',
    issues: ''
  }));

  // Plant Breakdown state
  // NEW: Tracks whether batch manager has enabled plant breakdown reporting.
  // OLD: Did not exist — there was no plant material tracking on the daily report.
  // NEW: plantBreakdown toggles the section; plantMaterials holds each material's
  //      name, entered amount, and type ('Standard' or 'Custom').
  const [plantBreakdown, setPlantBreakdown] = useState(false);
  const [plantMaterials, setPlantMaterials] = useState([
    { name: 'Gravel',    amount: '', type: 'Standard' },
    { name: 'Limestone', amount: '', type: 'Standard' },
    { name: 'MudRock',   amount: '', type: 'Standard' },
    { name: 'Cement',    amount: '', type: 'Standard' }
  ]);
  // NEW: Holds the name typed for a new custom material before it is added to the list.
  const [newMaterialName, setNewMaterialName] = useState('');

  // Driver work status - initialized with known drivers + 2 blanks
  // FIX: All three statuses (halfDay, fullDay, absent) are included and mutually exclusive
  const [driverStatus, setDriverStatus] = useState({
    'Brent':   { halfDay: false, fullDay: false, absent: false },
    'Matt':    { halfDay: false, fullDay: false, absent: false },
    'Calvin':  { halfDay: false, fullDay: false, absent: false },
    'Jerron':  { halfDay: false, fullDay: false, absent: false },
    'Nic':     { halfDay: false, fullDay: false, absent: false },
    'Drew':    { halfDay: false, fullDay: false, absent: false },
    'Derik':   { halfDay: false, fullDay: false, absent: false },
    'Test':    { halfDay: false, fullDay: false, absent: false },
    'Custom1': { name: '', halfDay: false, fullDay: false, absent: false },
    'Custom2': { name: '', halfDay: false, fullDay: false, absent: false }
  });

  // Dynamic driver list fetched from Notion Driver Management database.
  // OLD: Drivers were hardcoded in DRIVERS array and driverStatus initial state.
  // NEW: Fetched from Notion on load so batch manager can add/remove without code changes.
  const [driverList, setDriverList] = useState([]);

  // Manage drivers screen state
  const [newDriverName, setNewDriverName] = useState('');
  const [newDriverRole, setNewDriverRole] = useState('Driver');
  const [driverMgmtStatus, setDriverMgmtStatus] = useState(null); // feedback messages
  // NEW: Tracks which screen launched manage-drivers so Back goes to the right place
  const [previousTrackingMode, setPreviousTrackingMode] = useState('supervisor-menu');

  // Helper: builds driverStatus shape from the fetched driver list
  const buildDriverStatus = (drivers) => {
    const status = {};
    drivers
      .filter(d => d.inBatchReport)
      .sort((a, b) => a.order - b.order)
      .forEach(d => {
        status[d.name] = { halfDay: false, fullDay: false, absent: false };
      });
    // Always keep custom slots at the end
    status['Custom1'] = { name: '', halfDay: false, fullDay: false, absent: false };
    status['Custom2'] = { name: '', halfDay: false, fullDay: false, absent: false };
    return status;
  };
  
  // Feedback state
  const [submitStatus, setSubmitStatus] = useState(null);
  const [isLoading, setIsLoading] = useState(false); // Loading indicator
  
  // Completion screen state
  const [showCompletionScreen, setShowCompletionScreen] = useState(false);
  const [completionData, setCompletionData] = useState(null);
  
  // Dark mode state
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('darkMode');
    return saved === 'true';
  });
  
  // Toggle dark mode function
  const toggleDarkMode = () => {
    setDarkMode(prev => {
      const newValue = !prev;
      localStorage.setItem('darkMode', newValue);
      return newValue;
    });
  };
  
  // Online/offline state
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  
  // Mileage alert state
  const [mileageAlert, setMileageAlert] = useState(null);
  
  // Week at a glance data
  const [weekData, setWeekData] = useState(null);
  const [loadingWeekData, setLoadingWeekData] = useState(false);
  
  // Fleet status data
  const [fleetStatus, setFleetStatus] = useState(null);
  const [loadingFleetStatus, setLoadingFleetStatus] = useState(false);
  
  // Edit entries state
  const [recentEntries, setRecentEntries] = useState(null);
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [showOverrideModal, setShowOverrideModal] = useState(false);
  const [overrideData, setOverrideData] = useState({
    supervisorName: '',
    reason: '',
    changes: {}
  });
  
  // Capacity planning state
  const [capacityData, setCapacityData] = useState(null);
  const [loadingCapacityData, setLoadingCapacityData] = useState(false);
  const [selectedQuarter, setSelectedQuarter] = useState('q1-2026');
  const [showCapacityTable, setShowCapacityTable] = useState(false);
  
  // Pre-trip checklist state
  const [showPreTripChecklist, setShowPreTripChecklist] = useState(false);
  const [preTripChecklist, setPreTripChecklist] = useState({
    tires: false,
    oilLevel: false,
    beltsHoses: false,
    mirrors: false,
    windshieldWipers: false,
    lights: false,
    headlights: false,
    brakeLights: false,
    turnSignals: false,
    hazardLights: false,
    safetyEquipment: false,
    // Trailer items (conditional)
    hasTrailer: false,
    coupler: false,
    safetyChains: false,
    // Issues tracking
    issues: ''
  });
  
  // Job site timing state
  const [jobSiteArrivalTime, setJobSiteArrivalTime] = useState(null);
  const [jobSiteDepartureTime, setJobSiteDepartureTime] = useState(null);
  // OLD: const [showJobSiteButtons, setShowJobSiteButtons] = useState(false);
  // NEW: the value is no longer read (job-site buttons show whenever a shift is open);
  //      the setter is kept so existing calls stay harmless.
  const [, setShowJobSiteButtons] = useState(false);

  // NEW: Stores the last ending mileage for the selected truck.
  // OLD: Did not exist — mileageStart was always blank when starting a new shift.
  // NEW: Pre-populated from the truck's most recent completed entry so drivers
  //      don't have to manually read and re-enter the odometer each time.
  const [lastTruckMileage, setLastTruckMileage] = useState(null);

  // NEW (Dec 2026): refs that block a second submit while the first is still sending.
  // OLD: Nothing stopped a quick double tap — Matt has two shifts started within one
  //      second on 10/22. NEW: each submit function returns early if its ref is set.
  const mileageSubmitLock = useRef(false);
  const fuelSubmitLock = useRef(false);
  const reportSubmitLock = useRef(false);

  // NEW: Ending mileage carried over from the end-of-day fuel screen.
  // OLD: The fuel screen put the odometer into the ending-mileage box, but the open-shift
  //      lookup that runs when the mileage screen opens immediately reset it to blank.
  const pendingEndMileageRef = useRef('');

  // NEW (Dec 2026): One place that turns the server's open-shift answer into app state.
  // OLD: The same code was copied three times and dropped the shift's start time
  //      (so delivery time was never calculated), created time (the "Started:" line
  //      showed "Invalid Date"), and which truck the shift was on.
  const applyOpenShift = useCallback((data) => {
    const pending = pendingEndMileageRef.current;
    pendingEndMileageRef.current = '';
    setIncompleteEntry({
      id: data.pageId,
      date: data.date,
      state: data.currentState,
      mileageStart: data.startMileage,
      truck: data.truck,
      // Start Time is saved in the app's Central-as-UTC format (see getCentralISOString).
      startTime: data.startTime || '',
      // created_time is Notion's real UTC time — used only if Start Time is missing.
      createdTime: data.createdTime || ''
    });
    setMileageData({
      date: data.date,
      state: data.currentState,
      mileageStart: String(data.startMileage),
      mileageEnd: pending || ''
    });
    // NEW: Restore job-site times already saved for this shift (survive a reload).
    setJobSiteArrivalTime(data.jobSiteArrival || null);
    setJobSiteDepartureTime(data.jobSiteDeparture || null);

    // OLD: If the driver's open shift was on a DIFFERENT truck, the app silently loaded
    //      it under the truck they had just picked, and they closed it with the wrong
    //      truck's odometer.
    // NEW: Switch to the shift's real truck and tell the driver why.
    if (data.differentTruck && data.truck) {
      setSelectedTruck(data.truck);
      setSubmitStatus({
        type: 'error',
        message: `⚠️ You still have an open shift on ${data.truck} from ${data.date}. Close that one first — enter ${data.truck}'s odometer reading.`
      });
    }
  }, []);

  // Check for incomplete mileage entry - wrapped in useCallback
  const checkForIncompleteEntry = useCallback(async () => {
    setCheckingIncomplete(true);
    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    
    try {
      const response = await fetch(
        `https://mileage-tracker-final.vercel.app/api/driver?action=check-incomplete&driver=${encodeURIComponent(driverName)}&truck=${encodeURIComponent(selectedTruck)}`
      );
      
      const data = await response.json();
      
      if (data.hasIncomplete) {
        applyOpenShift(data);
      } else {
        setIncompleteEntry(null);
      }
    } catch (error) {
      console.error('Error checking for incomplete entry:', error);
    } finally {
      setCheckingIncomplete(false);
    }
  }, [currentDriver, customDriverName, selectedTruck, applyOpenShift]);

  // Smart mileage validation
  const validateMileage = (start, end, type = 'trip') => {
    const startNum = parseFloat(start);
    const endNum = parseFloat(end);
    const diff = endNum - startNum;
    
    if (isNaN(startNum) || isNaN(endNum)) return null;
    
    // Negative mileage
    if (diff < 0) {
      return {
        type: 'error',
        message: '⚠️ Ending mileage is less than starting mileage. Please check your numbers.'
      };
    }
    
    // OLD: The 300-mile warning was checked first, and the >1000-mile check after it
    //      was also only a dismissible warning — so it could never block anything,
    //      and a 460,113-mile shift went through.
    // NEW: Over 1000 miles is an ERROR that blocks submit (the server enforces it too).
    if (diff > 1000) {
      return {
        type: 'error',
        message: `⛔ That's ${diff.toFixed(1)} miles for one shift. Check the odometer — if the starting mileage is wrong, ask a supervisor to fix it in Edit Entries.`
      };
    }

    // Single trip > 300 miles (unusual for local concrete delivery)
    // Still a warning: the driver must tap "Numbers are Correct" before submitting.
    if (type === 'trip' && diff > 300) {
      return {
        type: 'warning',
        message: `⚠️ This trip shows ${diff.toFixed(1)} miles. That's unusually high for a single shift. Double-check your numbers?`
      };
    }
    
    return null;
  };

  // Determine state from GPS coordinates
  const getStateFromCoordinates = (latitude, longitude) => {
    // Nebraska/Kansas border is approximately at 40°N latitude
    // Nebraska is north of the border, Kansas is south
    
    // Rough boundaries:
    // Nebraska: 40°N to 43°N, -104°W to -95.3°W
    // Kansas: 37°N to 40°N, -102°W to -94.6°W
    
    if (latitude >= 40.0) {
      return 'Nebraska';
    } else if (latitude < 40.0 && latitude >= 37.0) {
      return 'Kansas';
    }
    
    // Default to Nebraska if coordinates are unclear
    return 'Nebraska';
  };

  // Check GPS location and detect state crossing
  const checkGPSLocation = useCallback(() => {
    if (!incompleteEntry) return;
    
    // Don't check if modal is already open
    if (showCrossStateModal) return;
    
    // Check if GPS is available
    if (!navigator.geolocation) {
      console.log('Geolocation not supported');
      return;
    }
    
    setCheckingLocation(true);
    
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        const detectedState = getStateFromCoordinates(latitude, longitude);
        
        console.log(`GPS Location: ${latitude}, ${longitude}`);
        console.log(`Detected State: ${detectedState}`);
        console.log(`Shift State: ${incompleteEntry.state}`);
        
        // If detected state is different from shift state, prompt user
        if (detectedState !== incompleteEntry.state) {
          setDetectedStateCrossing(true);
          setNewState(detectedState);
          // Auto-open the cross state modal with detected state
          setTimeout(() => {
            setShowCrossStateModal(true);
          }, 1000); // Small delay to let the page load
        }
        
        setCheckingLocation(false);
        setGpsPermission('granted');
      },
      (error) => {
        console.log('GPS Error:', error.message);
        setCheckingLocation(false);
        
        if (error.code === 1) {
          setGpsPermission('denied');
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000 // Cache location for 1 minute
      }
    );
  }, [incompleteEntry, showCrossStateModal]);

  // Check for incomplete entries when entering mileage OR fuel mode
  // OLD: Only ran for 'mileage'. Going Back to the menu clears the open shift, so on the
  //      fuel screen the app never knew a shift was open: the "Last fuel stop of the day?"
  //      question never appeared, fueling never led into closing the shift, and the
  //      odometer was never saved (blank on all 56 fill-ups).
  // NEW: Also runs for 'fuel'.
  useEffect(() => {
    if ((trackingMode === 'mileage' || trackingMode === 'fuel') && selectedTruck) {
      checkForIncompleteEntry();
    }
  }, [trackingMode, selectedTruck, checkForIncompleteEntry]);

  // Check GPS location when incomplete entry is found
  useEffect(() => {
    if (incompleteEntry && trackingMode === 'mileage') {
      // Wait a bit for the page to render, then check GPS
      const timer = setTimeout(() => {
        checkGPSLocation();
      }, 1500);
      
      return () => clearTimeout(timer);
    }
  }, [incompleteEntry, trackingMode, checkGPSLocation]);
  
  // Dark mode effect
  useEffect(() => {
    document.body.classList.toggle('dark-mode', darkMode);
    localStorage.setItem('darkMode', darkMode);
  }, [darkMode]);

  // Fetch driver list from Notion Driver Management database on app load.
  // OLD: Driver list was hardcoded — required a code deploy to add/remove drivers.
  // NEW: Fetched on mount so batch manager changes in Notion take effect immediately.
  useEffect(() => {
    const fetchDriverList = async () => {
      try {
        const response = await fetch('https://mileage-tracker-final.vercel.app/api/manage-drivers');
        const data = await response.json();
        if (data.success && data.drivers.length > 0) {
          setDriverList(data.drivers);
        }
      } catch (error) {
        console.error('Error fetching driver list — using hardcoded fallback:', error);
      }
    };
    fetchDriverList();
  }, []);

  // Rebuild driverStatus for batch report whenever driver list updates.
  // OLD: driverStatus was static and only reset with hardcoded names.
  // NEW: Rebuilt from the Notion driver list so new drivers appear automatically.
  useEffect(() => {
    if (driverList.length > 0) {
      setDriverStatus(buildDriverStatus(driverList));
    }
  }, [driverList]);
  
  // Online/offline detection
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  
  // NEW: Pre-populate fuel odometer field when driver enters fuel tracking mode
  // Also resets fuelEndOfDay so the question is asked fresh each time
  useEffect(() => {
    if (trackingMode === 'fuel') {
      // Reset end-of-day question on each entry to fuel mode
      setFuelEndOfDay(null);
      // OLD: Pre-filled the odometer with the shift's STARTING mileage. On the end-of-day
      //      screen that number was then carried into "Ending Mileage", so a driver who
      //      just tapped through closed the shift at 0 miles.
      // NEW: Only pre-fill when there's NO open shift (truck hasn't moved since its last
      //      shift ended). With an open shift the box starts empty and shows the start
      //      mileage as a hint instead.
      const odometerValue = !incompleteEntry && lastTruckMileage ? lastTruckMileage : '';
      setFuelData(prev => ({
        ...prev,
        odometer: odometerValue ? odometerValue.toString() : ''
      }));
      // OLD: Fuel State always defaulted to 'Nebraska'.
      // NEW: Defaults to the state of the driver's active shift when one exists.
      // WHY: Drivers fueling in Kansas mid-shift would otherwise submit 'Nebraska'
      //      unless they noticed and changed it. They can still change it on screen.
      if (incompleteEntry?.state) {
        setFuelData(prev => ({
          ...prev,
          state: incompleteEntry.state
        }));
      }
    }
  }, [trackingMode, incompleteEntry, lastTruckMileage]);

  // Fetch week data when entering week-at-a-glance mode
  useEffect(() => {
    if (trackingMode === 'week-at-a-glance') {
      const fetchWeekData = async () => {
        setLoadingWeekData(true);
        try {
          const response = await supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=week-at-a-glance');
          const data = await response.json();
          if (data.success) {
            setWeekData(data);
          }
        } catch (error) {
          console.error('Error fetching week data:', error);
        } finally {
          setLoadingWeekData(false);
        }
      };
      fetchWeekData();
    }
  }, [trackingMode]);
  
  // Fetch fleet status when entering fleet-status mode
  useEffect(() => {
    if (trackingMode === 'fleet-status') {
      const fetchFleetStatus = async () => {
        setLoadingFleetStatus(true);
        try {
          const response = await supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=fleet-status');
          const data = await response.json();
          if (data.success) {
            setFleetStatus(data);
          }
        } catch (error) {
          console.error('Error fetching fleet status:', error);
        } finally {
          setLoadingFleetStatus(false);
        }
      };
      fetchFleetStatus();
    }
  }, [trackingMode]);
  
  // Fetch recent entries when entering edit-entries mode
  useEffect(() => {
    if (trackingMode === 'edit-entries') {
      const fetchRecentEntries = async () => {
        setLoadingEntries(true);
        try {
          // Fetch both mileage and fuel entries (all historical data)
          // FIX: Previously used Promise.all which caused BOTH to fail if either failed.
          // OLD: if (mileageData.success && fuelData.success) — nothing shown if either fails
          // NEW: Each fetch is handled independently so a fuel DB error doesn't hide mileage entries
          const [mileageRes, fuelRes] = await Promise.all([
            supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=recent-entries&type=mileage&days=9999'),
            supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=recent-entries&type=fuel&days=9999')
          ]);

          const mileageData = await mileageRes.json();
          const fuelData = await fuelRes.json();

          // Show whatever data is available — don't require both to succeed
          setRecentEntries({
            mileage: mileageData.success ? (mileageData.entries || []) : [],
            fuel: fuelData.success ? (fuelData.entries || []) : []
          });

          // Log failures so they show up in Vercel logs for debugging
          if (!mileageData.success) {
            console.error('Failed to load mileage entries:', mileageData.error);
          }
          if (!fuelData.success) {
            console.error('Failed to load fuel entries:', fuelData.error);
          }
        } catch (error) {
          console.error('Error fetching recent entries:', error);
          // Set empty arrays so the UI renders with "No entries found" instead of blank
          setRecentEntries({ mileage: [], fuel: [] });
        } finally {
          setLoadingEntries(false);
        }
      };
      fetchRecentEntries();
    }
  }, [trackingMode]);
  
  // Fetch capacity data when entering capacity-planning mode
  useEffect(() => {
    if (trackingMode === 'capacity-planning') {
      fetchCapacityData(selectedQuarter);
    }
  }, [trackingMode, selectedQuarter]);
  
  // Load Chart.js library when needed
  useEffect(() => {
    // Check if Chart.js is already loaded
    if (window.Chart) return;
    
    // Load Chart.js from CDN
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js';
    script.async = true;
    script.onload = () => {
      console.log('Chart.js loaded successfully');
    };
    script.onerror = () => {
      console.error('Failed to load Chart.js');
    };
    document.head.appendChild(script);
    
    return () => {
      // Cleanup: remove script if component unmounts
      if (document.head.contains(script)) {
        document.head.removeChild(script);
      }
    };
  }, []);
  
  // Render Chart.js capacity chart when data loads
  useEffect(() => {
    if (capacityData && trackingMode === 'capacity-planning' && !showCapacityTable) {
      const ctx = document.getElementById('capacityChart');
      if (!ctx) return;
      
      // Wait for Chart.js to be available
      if (!window.Chart) {
        console.log('Waiting for Chart.js to load...');
        return;
      }
      
      // Destroy existing chart if any
      const existingChart = window.capacityChartInstance;
      if (existingChart) {
        existingChart.destroy();
      }
      
      // Prepare chart data
      const labels = capacityData.dailyData.map(day => {
        const date = new Date(day.date);
        return `${date.getMonth() + 1}/${date.getDate()}`;
      });
      
      const loadsData = capacityData.dailyData.map(day => day.loads);
      const capacityData_values = capacityData.dailyData.map(day => day.maxCapacity);
      
      // Create new chart
      const newChart = new window.Chart(ctx, {
        type: 'line',
        data: {
          labels: labels,
          datasets: [
            {
              label: 'Daily Loads',
              data: loadsData,
              borderColor: '#FF7E26',
              backgroundColor: 'rgba(255, 126, 38, 0.1)',
              borderWidth: 3,
              fill: true,
              tension: 0.4,
              pointRadius: 4,
              pointHoverRadius: 6
            },
            {
              label: 'Max Capacity',
              data: capacityData_values,
              borderColor: '#e53e3e',
              backgroundColor: 'transparent',
              borderWidth: 2,
              borderDash: [5, 5],
              fill: false,
              pointRadius: 0
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: true,
          plugins: {
            legend: {
              display: true,
              position: 'top',
              labels: {
                color: darkMode ? '#e2e8f0' : '#2d3748',
                font: { size: 14, weight: '600' },
                padding: 15
              }
            },
            title: {
              display: true,
              text: 'Daily Loads vs Maximum Capacity',
              font: { size: 16, weight: 'bold' },
              color: darkMode ? '#e2e8f0' : '#2d3748'
            },
            tooltip: {
              mode: 'index',
              intersect: false,
              backgroundColor: darkMode ? 'rgba(45, 55, 72, 0.95)' : 'rgba(0, 0, 0, 0.8)',
              titleColor: '#fff',
              bodyColor: '#fff',
              borderColor: darkMode ? '#4a5568' : '#e2e8f0',
              borderWidth: 1
            }
          },
          scales: {
            y: {
              beginAtZero: true,
              title: {
                display: true,
                text: 'Number of Loads',
                color: darkMode ? '#e2e8f0' : '#2d3748'
              },
              grid: {
                color: darkMode ? '#4a5568' : '#e2e8f0'
              },
              ticks: {
                color: darkMode ? '#cbd5e0' : '#4a5568'
              }
            },
            x: {
              title: {
                display: true,
                text: 'Date',
                color: darkMode ? '#e2e8f0' : '#2d3748'
              },
              grid: {
                color: darkMode ? '#4a5568' : '#e2e8f0'
              },
              ticks: {
                color: darkMode ? '#cbd5e0' : '#4a5568'
              }
            }
          }
        }
      });
      
      window.capacityChartInstance = newChart;
    }
  }, [capacityData, trackingMode, showCapacityTable, darkMode]);
  
  // Render concrete yardage chart when data loads
  useEffect(() => {
    if (capacityData && trackingMode === 'capacity-planning' && !showCapacityTable) {
      const ctx = document.getElementById('concreteChart');
      if (!ctx) return;
      
      // Wait for Chart.js to be available
      if (!window.Chart) {
        console.log('Waiting for Chart.js to load...');
        return;
      }
      
      // Destroy existing chart if any
      const existingChart = window.concreteChartInstance;
      if (existingChart) {
        existingChart.destroy();
      }
      
      // Prepare chart data
      const labels = capacityData.dailyData.map(day => {
        const date = new Date(day.date);
        return `${date.getMonth() + 1}/${date.getDate()}`;
      });
      
      const concreteData = capacityData.dailyData.map(day => day.concreteYards || 0);
      
      // Create new chart
      const newChart = new window.Chart(ctx, {
        type: 'line',
        data: {
          labels: labels,
          datasets: [
            {
              label: 'Concrete Delivered (Yards)',
              data: concreteData,
              borderColor: '#38b2ac',
              backgroundColor: 'rgba(56, 178, 172, 0.1)',
              borderWidth: 3,
              fill: true,
              tension: 0.4,
              pointRadius: 4,
              pointHoverRadius: 6,
              pointBackgroundColor: '#38b2ac'
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: true,
          plugins: {
            legend: {
              display: true,
              position: 'top',
              labels: {
                color: darkMode ? '#e2e8f0' : '#2d3748',
                font: { size: 14, weight: '600' },
                padding: 15
              }
            },
            title: {
              display: true,
              text: 'Daily Concrete Delivered',
              font: { size: 16, weight: 'bold' },
              color: darkMode ? '#e2e8f0' : '#2d3748'
            },
            tooltip: {
              mode: 'index',
              intersect: false,
              backgroundColor: darkMode ? 'rgba(45, 55, 72, 0.95)' : 'rgba(0, 0, 0, 0.8)',
              titleColor: '#fff',
              bodyColor: '#fff',
              borderColor: darkMode ? '#4a5568' : '#e2e8f0',
              borderWidth: 1,
              callbacks: {
                label: function(context) {
                  return `${context.dataset.label}: ${context.parsed.y} yards`;
                }
              }
            }
          },
          scales: {
            y: {
              beginAtZero: true,
              title: {
                display: true,
                text: 'Yards of Concrete',
                color: darkMode ? '#e2e8f0' : '#2d3748'
              },
              grid: {
                color: darkMode ? '#4a5568' : '#e2e8f0'
              },
              ticks: {
                color: darkMode ? '#cbd5e0' : '#4a5568'
              }
            },
            x: {
              title: {
                display: true,
                text: 'Date',
                color: darkMode ? '#e2e8f0' : '#2d3748'
              },
              grid: {
                color: darkMode ? '#4a5568' : '#e2e8f0'
              },
              ticks: {
                color: darkMode ? '#cbd5e0' : '#4a5568'
              }
            }
          }
        }
      });
      
      window.concreteChartInstance = newChart;
    }
  }, [capacityData, trackingMode, showCapacityTable, darkMode]);
  
  // Function to fetch capacity data
  const fetchCapacityData = async (quarter) => {
    setLoadingCapacityData(true);
    try {
      // Define quarter date ranges
      const quarters = {
        'q1-2026': { start: '2026-01-01', end: '2026-03-31' },
        'q2-2026': { start: '2026-04-01', end: '2026-06-30' },
        'q3-2026': { start: '2026-07-01', end: '2026-09-30' },
        'q4-2026': { start: '2026-10-01', end: '2026-12-31' },
        'q1-2025': { start: '2025-01-01', end: '2025-03-31' },
        'q4-2025': { start: '2025-10-01', end: '2025-12-31' }
      };
      
      const dateRange = quarters[quarter];
      
      // OLD: fetch(...). NEW: supFetch — sends the supervisor PIN.
      const response = await supFetch(
        `https://mileage-tracker-final.vercel.app/api/supervisor-data?view=capacity&startDate=${dateRange.start}&endDate=${dateRange.end}`
      );
      
      const data = await response.json();
      
      if (data.success) {
        setCapacityData(data);
      } else {
        console.error('Failed to fetch capacity data:', data.error);
        setCapacityData(null);
      }
    } catch (error) {
      console.error('Error fetching capacity data:', error);
      setCapacityData(null);
    } finally {
      setLoadingCapacityData(false);
    }
  };

  // NEW: Routes the driver correctly after pre-trip completes (or is skipped).
  // OLD: Did not exist — driver always went to mode selection, then checkForIncompleteEntry
  //      fired only after they clicked "Track Mileage", causing a double-entry confusion.
  // NEW: Immediately checks for an in-progress shift for this driver + truck.
  //      If found  → sets incompleteEntry and jumps straight to mileage "Complete Shift" screen.
  //      If not found → pre-populates starting mileage from last shift and shows mode selection.
  const checkAndRouteAfterPretrip = async (truck) => {
    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    try {
      const response = await fetch(
        `https://mileage-tracker-final.vercel.app/api/driver?action=check-incomplete&driver=${encodeURIComponent(driverName)}&truck=${encodeURIComponent(truck)}`
      );
      const data = await response.json();

      if (data.hasIncomplete) {
        // Active shift found — go straight to "Complete Shift" screen, skip mode selection
        // OLD: copied fields by hand (lost start time and truck). NEW: applyOpenShift.
        applyOpenShift(data);
        setTrackingMode('mileage');
      } else {
        // No active shift — pre-populate start mileage for new shift, show mode selection
        await fetchLastTruckMileage(truck);
      }
    } catch (error) {
      console.error('Error in checkAndRouteAfterPretrip:', error);
      // Fall through to normal mode selection on error
    }
  };

  // NEW: Fetches the last ending mileage for a truck after pre-trip checklist completes.
  // OLD: Did not exist — mileageStart was always blank.
  // NEW: Calls get-last-mileage API filtered by truck only, then pre-populates mileageStart.
  //      Driver can still edit the value manually if needed.
  const fetchLastTruckMileage = async (truck) => {
    try {
      const response = await fetch(
        `https://mileage-tracker-final.vercel.app/api/driver?action=get-last-mileage&truck=${encodeURIComponent(truck)}`
      );
      const data = await response.json();
      if (data.success && data.hasLastMileage && data.lastEndMileage) {
        setLastTruckMileage(data.lastEndMileage);
        setMileageData(prev => ({
          ...prev,
          mileageStart: data.lastEndMileage.toString()
        }));
      }
    } catch (error) {
      console.error('Error fetching last truck mileage:', error);
      // Silently fail — driver will just enter mileage manually
    }
  };

  // Handle login
  // OLD: Anyone choosing "Batch Manager" went straight into the supervisor menu.
  // NEW: Batch managers must enter the supervisor PIN, checked by the server.
  const handleLogin = async () => {
    const isBatchMgr = BATCH_MANAGERS.includes(currentDriver);
    
    if (currentDriver && (currentDriver !== 'Other' || customDriverName.trim())) {
      if (isBatchMgr) {
        saveSupervisorPin(pinInput.trim());
        setIsLoading(true);
        try {
          const check = await supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=verify-pin');
          if (check.status === 401) {
            saveSupervisorPin('');
            setLoginError('Wrong PIN. Please try again.');
            return;
          }
        } catch (err) {
          setLoginError('Could not reach the server to check the PIN. Check your signal.');
          saveSupervisorPin('');
          return;
        } finally {
          setIsLoading(false);
        }
      }
      setLoginError('');
      setPinInput('');
      setIsLoggedIn(true);
      setIsBatchManager(isBatchMgr);
      
      // Batch managers/supervisors go to supervisor menu (not directly to daily report)
      if (isBatchMgr) {
        setTrackingMode('supervisor-menu');
      }
    } else {
      alert('Please select a driver name');
    }
  };

  // Handle logout
  const handleLogout = () => {
    saveSupervisorPin(''); // NEW: forget the supervisor PIN on logout
    setIsLoggedIn(false);
    setCurrentDriver('');
    setCustomDriverName('');
    setSelectedTruck('');
    setTrackingMode(null);
    setIncompleteEntry(null);
    setLastTruckMileage(null); // NEW: clear pre-populated mileage on logout
  };

  // Handle truck selection
  // OLD: Always showed pre-trip checklist every time a truck was selected
  // NEW: Checks localStorage for pretrip_${truck}_${date} key.
  //      If found (pre-trip already done today) → skips checklist and routes directly.
  //      If not found → shows pre-trip checklist as normal.
  const handleTruckSelect = (truck) => {
    setAnimationClass('slide-in-right');
    setSelectedTruck(truck);

    const today = getCentralDateString();
    // FIX: Include driver name in key so two different 'Other' drivers on the
    // same truck the same day don't share the same pre-trip record.
    // OLD: `pretrip_${truck}_${today}` — driver-agnostic, caused collisions
    // NEW: `pretrip_${driverName}_${truck}_${today}` — unique per driver per truck per day
    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    const preTripKey = `pretrip_${driverName}_${truck}_${today}`;
    const alreadyDone = localStorage.getItem(preTripKey);

    if (alreadyDone) {
      setShowPreTripChecklist(false);
      setTimeout(() => checkAndRouteAfterPretrip(truck), 100);
    } else {
      setShowPreTripChecklist(true);
    }
  };

  // Handle mode selection
  const handleModeSelect = (mode) => {
    setAnimationClass('slide-in-right');
    setTrackingMode(mode);
    setSubmitStatus(null);
  };
  
  // Handle pre-trip checklist submission
  const submitPreTripChecklist = async () => {
    const today = getCentralDateString();
    setIsLoading(true);
    
    // No validation needed - unchecked = good, checked = issue
    // Drivers only check boxes when there are problems
    
    // Save to Notion
    try {
      const response = await fetch('https://mileage-tracker-final.vercel.app/api/submit-pretrip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          // OLD: driver: currentDriver — sent the word "Other" for typed-in names.
          // NEW: sends the name the driver typed.
          driver: currentDriver === 'Other' ? customDriverName : currentDriver,
          truck: selectedTruck,
          date: today,
          checklist: preTripChecklist
        }),
      });
      
      if (response.ok) {
        // Checklist complete, proceed to mode selection
        setShowPreTripChecklist(false);
        // FIX: Key now includes driver name so 'Other' drivers don't collide
        // OLD: `pretrip_${selectedTruck}_${today}` — driver-agnostic
        // NEW: `pretrip_${driverNameForKey}_${selectedTruck}_${today}` — unique per driver
        const today = getCentralDateString();
        const driverNameForKey = currentDriver === 'Other' ? customDriverName : currentDriver;
        localStorage.setItem(`pretrip_${driverNameForKey}_${selectedTruck}_${today}`, 'true');
        // NEW: Route directly based on whether an active shift exists
        await checkAndRouteAfterPretrip(selectedTruck);
        // Reset checklist for next time
        setPreTripChecklist({
          tires: false,
          oilLevel: false,
          beltsHoses: false,
          mirrors: false,
          windshieldWipers: false,
          lights: false,
          headlights: false,
          brakeLights: false,
          turnSignals: false,
          hazardLights: false,
          safetyEquipment: false,
          hasTrailer: false,
          coupler: false,
          safetyChains: false,
          issues: ''
        });
      } else {
        throw new Error('Failed to submit checklist');
      }
    } catch (error) {
      console.error('Error submitting pre-trip checklist:', error);
      alert('Failed to submit checklist. Please try again.');
      setIsLoading(false);
    }
    setIsLoading(false);
  };
  
  // Handle "All Good - No Issues" bypass
  const handleAllGood = async () => {
    const today = getCentralDateString();
    setIsLoading(true);
    
    // All boxes UNCHECKED = everything is good (matches paper form)
    const allGood = {
      tires: false,
      oilLevel: false,
      beltsHoses: false,
      mirrors: false,
      windshieldWipers: false,
      lights: false,
      headlights: false,
      brakeLights: false,
      turnSignals: false,
      hazardLights: false,
      safetyEquipment: false,
      hasTrailer: preTripChecklist.hasTrailer,
      coupler: false,
      safetyChains: false,
      issues: 'No issues - all good'
    };
    
    // Save to Notion
    try {
      const response = await fetch('https://mileage-tracker-final.vercel.app/api/submit-pretrip', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          // OLD: driver: currentDriver — sent the word "Other" for typed-in names.
          // NEW: sends the name the driver typed.
          driver: currentDriver === 'Other' ? customDriverName : currentDriver,
          truck: selectedTruck,
          date: today,
          checklist: allGood
        }),
      });
      
      if (response.ok) {
        // Checklist bypassed, proceed to mode selection
        setShowPreTripChecklist(false);
        // FIX: Key now includes driver name so 'Other' drivers don't collide
        // OLD: `pretrip_${selectedTruck}_${today}` — driver-agnostic
        // NEW: `pretrip_${driverNameForKey}_${selectedTruck}_${today}` — unique per driver
        const today = getCentralDateString();
        const driverNameForKey = currentDriver === 'Other' ? customDriverName : currentDriver;
        localStorage.setItem(`pretrip_${driverNameForKey}_${selectedTruck}_${today}`, 'true');
        // NEW: Route directly based on whether an active shift exists
        await checkAndRouteAfterPretrip(selectedTruck);
        // Reset checklist
        setPreTripChecklist({
          tires: false,
          oilLevel: false,
          beltsHoses: false,
          mirrors: false,
          windshieldWipers: false,
          lights: false,
          headlights: false,
          brakeLights: false,
          turnSignals: false,
          hazardLights: false,
          safetyEquipment: false,
          hasTrailer: false,
          coupler: false,
          safetyChains: false,
          issues: ''
        });
      } else {
        throw new Error('Failed to submit checklist');
      }
    } catch (error) {
      console.error('Error submitting pre-trip checklist:', error);
      alert('Failed to submit. Please try again.');
      setIsLoading(false);
    }
    setIsLoading(false);
  };

  // Handle back button
  const handleBack = () => {
    setAnimationClass('slide-in-left');
    setFuelEndOfDay(null); // Reset end-of-day question when leaving fuel mode
    if (trackingMode) {
      // If batch manager, logout instead of going back to truck selection
      if (isBatchManager) {
        handleLogout();
        return;
      }
      
      setTrackingMode(null);
      setIncompleteEntry(null);
      setMileageAlert(null); // Clear any mileage alerts
      // Reset forms
      setMileageData({
        date: getCentralDateString(),
        state: 'Nebraska',
        mileageStart: '',
        mileageEnd: ''
      });
      setFuelData({
        date: getCentralDateString(),
        state: 'Nebraska',
        gallons: '',
        cost: '',
        location: '',
        odometer: ''
      });
    } else if (selectedTruck) {
      setSelectedTruck('');
      setLastTruckMileage(null); // NEW: clear pre-populated mileage when switching trucks
    }
  };

  // Handle crossing state line
  const handleCrossStateLine = async (e) => {
    e.preventDefault();
    
    if (!crossStateMileage || parseFloat(crossStateMileage) <= 0) {
      setSubmitStatus({ type: 'error', message: 'Please enter a valid mileage reading' });
      return;
    }
    
    if (parseFloat(crossStateMileage) <= parseFloat(incompleteEntry.mileageStart)) {
      setSubmitStatus({ type: 'error', message: 'Current mileage must be greater than starting mileage' });
      return;
    }
    
    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    
    try {
      // Step 1: Complete the current shift in the current state
      const completeResponse = await fetch('https://mileage-tracker-final.vercel.app/api/driver', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'complete-mileage',
          pageId: incompleteEntry.id,
          endMileage: parseFloat(crossStateMileage),
          endState: incompleteEntry.state || mileageData.state,
          endTime: getCentralISOString()
        }),
      });
      
      if (!completeResponse.ok) {
        throw new Error('Failed to complete current shift');
      }
      
      // Step 2: Start a new shift in the new state
      const startResponse = await fetch('https://mileage-tracker-final.vercel.app/api/driver', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action: 'start-mileage',
          driverName: driverName,
          truckNumber: selectedTruck,
          date: mileageData.date,
          currentState: newState,
          startMileage: parseFloat(crossStateMileage),
          startTime: getCentralISOString()
        }),
      });
      
      if (!startResponse.ok) {
        throw new Error('Failed to start new shift in new state');
      }
      
      // Success! Close modal and refresh incomplete entry
      setShowCrossStateModal(false);
      setCrossStateMileage('');
      setDetectedStateCrossing(false);
      setSubmitStatus({ 
        type: 'success', 
        message: `✅ Crossed into ${newState}! Continue driving and complete shift when done.` 
      });
      
      // Refresh to get the new incomplete entry
      setTimeout(() => {
        checkForIncompleteEntry();
      }, 1000);
      
    } catch (error) {
      console.error('Error crossing state line:', error);
      setSubmitStatus({ type: 'error', message: 'Failed to process state line crossing. Please try again.' });
    }
  };

  // Submit mileage data to Notion
  // Handle arriving on job site
  // NEW (Dec 2026): Saves job-site times to Notion as soon as they're tapped.
  // OLD: Held only on the phone until the shift closed (lost on reload, and
  //      Real-Time Operations could never show "At Job Site").
  const saveJobSiteTime = (fields) => {
    if (!incompleteEntry?.id) return;
    fetch('https://mileage-tracker-final.vercel.app/api/driver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'job-site', pageId: incompleteEntry.id, ...fields })
    }).catch(err => console.error('Could not save job site time:', err));
  };

  const handleArrivedOnJobSite = () => {
    const arrivalTime = getCentralISOString();
    setJobSiteArrivalTime(arrivalTime);
    saveJobSiteTime({ arrivalTime });
    setSubmitStatus({ 
      type: 'success', 
      message: `⏱️ Job site timer started at ${formatCentralTime(arrivalTime)}` 
    });
  };
  
  // Handle leaving job site
  const handleLeavingJobSite = () => {
    const departureTime = getCentralISOString();
    setJobSiteDepartureTime(departureTime);
    saveJobSiteTime({ departureTime });
    
    // Calculate job site duration
    if (jobSiteArrivalTime) {
      const arrival = new Date(jobSiteArrivalTime);
      const departure = new Date(departureTime);
      const durationMs = departure - arrival;
      const hours = Math.floor(durationMs / (1000 * 60 * 60));
      const minutes = Math.floor((durationMs % (1000 * 60 * 60)) / (1000 * 60));
      
      setSubmitStatus({ 
        type: 'success', 
        message: `✅ Job site time: ${hours}h ${minutes}m` 
      });
    }
  };

  const submitMileageData = async (e) => {
    e.preventDefault();

    // NEW: Ignore a second tap while the first submit is still sending.
    if (mileageSubmitLock.current) return;

    // NEW: Say so plainly when offline instead of failing with a generic error.
    if (!navigator.onLine) {
      setSubmitStatus({ type: 'error', message: OFFLINE_MESSAGE });
      return;
    }

    // NEW: Don't submit while a mileage problem is showing.
    // OLD: The warning box was shown, but Submit still went through.
    // NEW: Errors must be fixed; warnings need "Numbers are Correct" first.
    if (mileageAlert) {
      setSubmitStatus({
        type: 'error',
        message: mileageAlert.type === 'error'
          ? 'Fix the mileage above before submitting.'
          : 'Tap "Numbers are Correct" or fix the mileage before submitting.'
      });
      return;
    }

    mileageSubmitLock.current = true;
    setIsLoading(true);
    try {
      await submitMileageDataInner();
    } finally {
      // OLD: Some early exits forgot setIsLoading(false), freezing the screen on
      //      "Submitting" until the app was reloaded (e.g. ending mileage too low).
      // NEW: Always cleared here, whatever happens above.
      mileageSubmitLock.current = false;
      setIsLoading(false);
    }
  };

  const submitMileageDataInner = async () => {
    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    
    // ALWAYS check for incomplete entry before starting a new shift
    // This is critical for historical data entry
    if (!incompleteEntry) {
      try {
        const checkResponse = await fetch(
          `https://mileage-tracker-final.vercel.app/api/driver?action=check-incomplete&driver=${encodeURIComponent(driverName)}&truck=${encodeURIComponent(selectedTruck)}`
        );
        const checkData = await checkResponse.json();
        
        if (checkData.hasIncomplete) {
          // Found an incomplete entry - block new entry creation
          // OLD: copied fields by hand. NEW: applyOpenShift (also handles a different truck).
          applyOpenShift(checkData);
          if (!checkData.differentTruck) {
            setSubmitStatus({ 
              type: 'error', 
              message: `⚠️ You have an active shift from ${checkData.date}. Please complete it before starting a new one.` 
            });
          }
          return; // Stop here - don't create new entry
        }
      } catch (error) {
        console.error('Error checking for incomplete entry:', error);
        // Continue — the server now also refuses a second open shift.
      }
    }
    
    // If completing an existing entry
    if (incompleteEntry) {
      const totalMiles = parseFloat(mileageData.mileageEnd) - parseFloat(mileageData.mileageStart);
      
      if (isNaN(totalMiles) || totalMiles < 0) {
        // OLD: alert(...) then `return` without clearing the loading screen (froze the app).
        // NEW: shows the message on screen; loading is cleared by submitMileageData.
        setSubmitStatus({ type: 'error', message: `Ending mileage must be at least the starting mileage (${mileageData.mileageStart}).` });
        return;
      }
      
      // Calculate total delivery time
      // OLD: new Date(incompleteEntry.timestamp) — `timestamp` was never set, so this was
      //      always NaN and Total Delivery Time was blank on every finished trip.
      // NEW: Uses the shift's saved Start Time (Central-as-UTC, compared with the same
      //      format), or Notion's created time (real UTC) if Start Time is missing.
      let totalDeliveryHours = null;
      if (incompleteEntry.startTime) {
        const ms = new Date(getCentralISOString()) - new Date(incompleteEntry.startTime);
        if (ms >= 0) totalDeliveryHours = (ms / (1000 * 60 * 60)).toFixed(2);
      } else if (incompleteEntry.createdTime) {
        const ms = new Date() - new Date(incompleteEntry.createdTime);
        if (ms >= 0) totalDeliveryHours = (ms / (1000 * 60 * 60)).toFixed(2);
      }
      
      // Calculate total job site time (if applicable)
      let totalJobSiteHours = 0;
      if (jobSiteArrivalTime && jobSiteDepartureTime) {
        const arrivalTime = new Date(jobSiteArrivalTime);
        const departureTime = new Date(jobSiteDepartureTime);
        const jobSiteTimeMs = departureTime - arrivalTime;
        totalJobSiteHours = (jobSiteTimeMs / (1000 * 60 * 60)).toFixed(2);
      }

      try {
        // Update the existing Notion entry
        const response = await fetch('https://mileage-tracker-final.vercel.app/api/driver', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'complete-mileage',
            pageId: incompleteEntry.id,
            endMileage: parseFloat(mileageData.mileageEnd),
            endState: mileageData.state,
            endTime: getCentralISOString(),
            jobSiteArrivalTime: jobSiteArrivalTime,
            jobSiteDepartureTime: jobSiteDepartureTime,
            totalDeliveryTime: totalDeliveryHours !== null ? parseFloat(totalDeliveryHours) : null,
            totalJobSiteTime: parseFloat(totalJobSiteHours)
          }),
        });

        const responseData = await response.json().catch(() => ({}));

        if (response.ok) {
          // Fetch all completed trips for this driver/truck/date to show full journey
          try {
            const tripsResponse = await fetch(
              `https://mileage-tracker-final.vercel.app/api/driver?action=get-daily-trips&driver=${encodeURIComponent(driverName)}&truck=${encodeURIComponent(selectedTruck)}&date=${mileageData.date}`
            );
            
            const tripsData = await tripsResponse.json();
            
            // Store completion data with all trips
            setCompletionData({
              driver: driverName,
              truck: selectedTruck,
              date: mileageData.date,
              trips: tripsData.trips || [],
              totalMiles: tripsData.totalMiles || totalMiles
            });
          } catch (fetchError) {
            console.error('Error fetching trips:', fetchError);
            // Fallback to single trip data
            setCompletionData({
              driver: driverName,
              truck: selectedTruck,
              date: mileageData.date,
              trips: [{
                state: mileageData.state,
                mileageStart: parseFloat(mileageData.mileageStart),
                mileageEnd: parseFloat(mileageData.mileageEnd),
                totalMiles: totalMiles,
                timestamp: getCentralISOString()
              }],
              totalMiles: totalMiles
            });
          }
          
          // Show completion screen
          setShowCompletionScreen(true);
          setIncompleteEntry(null);
          setMileageAlert(null); // Clear any alerts
          setShowJobSiteButtons(false); // Reset job site buttons
          setJobSiteArrivalTime(null); // Reset arrival time
          setJobSiteDepartureTime(null); // Reset departure time
          
          // Reset form
          setMileageData({
            date: getCentralDateString(),
            state: 'Nebraska',
            mileageStart: '',
            mileageEnd: ''
          });
        } else {
          // OLD: generic "Failed to submit data". NEW: shows the server's reason
          //      (e.g. mileage too high / lower than start).
          setSubmitStatus({ type: 'error', message: `❌ ${responseData.error || 'Failed to submit data'}${responseData.details ? ` — ${responseData.details}` : ''}` });
        }
      } catch (error) {
        console.error('Error completing mileage:', error);
        setSubmitStatus({ type: 'error', message: '❌ Network error — the shift was not closed. Please try again.' });
      }
    } else {
      // NEW: Starting mileage far from where this truck last ended needs a confirm.
      // WHY: A mistyped starting mileage throws off every mile on the shift.
      const startNum = parseFloat(mileageData.mileageStart);
      if (lastTruckMileage && !isNaN(startNum) && Math.abs(startNum - lastTruckMileage) > 1000) {
        const ok = window.confirm(
          `${selectedTruck} last ended at ${lastTruckMileage}. You entered ${startNum}, which is ${Math.abs(startNum - lastTruckMileage).toFixed(0)} miles different.\n\nIs that correct?`
        );
        if (!ok) return;
      }

      // Starting a new entry
      const payload = {
        action: 'start-mileage',
        driverName: driverName,
        truckNumber: selectedTruck,
        date: mileageData.date,
        currentState: mileageData.state,
        startMileage: startNum,
        startTime: getCentralISOString()
      };

      try {
        const response = await fetch('https://mileage-tracker-final.vercel.app/api/driver', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        const responseData = await response.json();

        if (response.ok) {
          setSubmitStatus({ type: 'success', message: '✅ Shift started! Come back later to enter your ending mileage.' });
          setMileageAlert(null); // Clear any alerts
          setShowJobSiteButtons(true); // Enable job site timing buttons
          // OLD: The new shift wasn't loaded, so the job-site buttons (which need it)
          //      never appeared until the app was reopened.
          // NEW: Load it right away.
          await checkForIncompleteEntry();
        } else if (response.status === 409 && responseData.openShift) {
          // NEW: Server says this driver already has an open shift — load that one.
          applyOpenShift({ ...responseData.openShift, hasIncomplete: true, differentTruck: responseData.openShift.truck !== selectedTruck });
          setSubmitStatus({ type: 'error', message: `⚠️ ${responseData.details}` });
        } else {
          const errorMsg = responseData.error || responseData.message || 'Failed to submit data';
          const errorDetails = responseData.details ? `\n${responseData.details}` : '';
          setSubmitStatus({ type: 'error', message: `❌ ${errorMsg}${errorDetails}` });
          console.error('Server error:', responseData);
        }
      } catch (error) {
        console.error('Error starting mileage:', error);
        setSubmitStatus({ type: 'error', message: '❌ Network error. Please check your connection and try again.' });
      }
    }
  };

  // Submit fuel data to Notion
  const submitFuelData = async (e) => {
    e.preventDefault();
    // NEW: block double taps and say so plainly when offline.
    if (fuelSubmitLock.current) return;
    if (!navigator.onLine) {
      setSubmitStatus({ type: 'error', message: OFFLINE_MESSAGE });
      return;
    }
    fuelSubmitLock.current = true;
    setIsLoading(true);

    const driverName = currentDriver === 'Other' ? customDriverName : currentDriver;
    // OLD: const isSemi = selectedTruck === 'Semi';
    // NEW: const isSemi = selectedTruck === 'Green Semi';
    // WHY: The truck is named 'Green Semi' in TRUCKS (and in the fuel form's own isSemi
    //      check). 'Semi' never matched, so cost and location were always dropped on
    //      submit even though the form showed those fields to Green Semi drivers.
    const isSemi = selectedTruck === 'Green Semi';

    const payload = {
      action: 'submit-fuel',
      driverName: driverName,
      truckNumber: selectedTruck,
      date: fuelData.date,
      // OLD: state was not sent at all.
      // NEW: Sends the state the driver selected on the fuel screen.
      // WHY: Notion's State column was blank on every fuel entry; needed for IFTA.
      state: fuelData.state,
      gallons: parseFloat(fuelData.gallons),
      // OLD: odometer: fuelEndOfDay && fuelData.odometer ? ... : null
      //      — only sent on end-of-day stops, which drivers couldn't reach, so the
      //      odometer the driver typed on the regular fuel screen was thrown away.
      // NEW: sent whenever the driver entered one.
      odometer: fuelData.odometer ? parseFloat(fuelData.odometer) : null,
      // OLD: cost was not sent at all.
      // NEW: Sends Total Cost for Green Semi (the only truck whose form asks for cost).
      // WHY: Drivers typed it in but it was never saved to Notion.
      cost: isSemi && fuelData.cost !== '' ? parseFloat(fuelData.cost) : null,
      location: isSemi ? (fuelData.location || 'N/A') : null,
      // OLD: the receipt photo was never sent. NEW: the shrunk photo is sent and the
      //      server attaches it to the "Receipt Image" column in Notion.
      receiptPhoto: isSemi && fuelData.fuelPhoto ? fuelData.fuelPhoto : null
    };

    try {
      const response = await fetch('https://mileage-tracker-final.vercel.app/api/driver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const fuelResponse = await response.json().catch(() => ({}));

      if (response.ok) {
        // NEW: Tell the driver if the photo didn't attach (the fuel entry still saved).
        const photoNote = fuelResponse.receiptSaved === false
          ? ' The receipt photo did not attach — keep the paper receipt.'
          : '';
        setSubmitStatus({ type: photoNote ? 'error' : 'success', message: `✅ Fuel saved.${photoNote}` });

        // Reset fuel form
        setFuelData({
          date: getCentralDateString(),
          state: 'Nebraska',
          gallons: '',
          cost: '',
          location: '',
          odometer: '',
          fuelPhoto: null
        });

        if (fuelEndOfDay && incompleteEntry) {
          // END OF DAY: pre-fill ending mileage from odometer and route to Complete Shift
          // OLD: Always redirected to mileage form without pre-filling ending mileage
          // NEW: Carries the odometer reading forward so driver just confirms and submits
          // OLD: setMileageData(...mileageEnd) — wiped out right away by the open-shift
          //      lookup that runs when the mileage screen opens.
          // NEW: Handed over through pendingEndMileageRef, which that lookup reads.
          if (fuelData.odometer) {
            pendingEndMileageRef.current = fuelData.odometer.toString();
            setMileageData(prev => ({
              ...prev,
              mileageEnd: fuelData.odometer.toString()
            }));
          }
          setFuelEndOfDay(null);
          setAnimationClass('slide-in-right');
          setTrackingMode('mileage');
        } else {
          // MID-SHIFT or no active shift: return to mode selection
          // OLD: Always redirected to mileage form
          // NEW: Returns to mode selection so driver can continue their shift
          setFuelEndOfDay(null);
          setAnimationClass('slide-in-left');
          setTrackingMode(null);
        }
      } else {
        throw new Error('Failed to submit data');
      }
    } catch (error) {
      console.error('Error submitting fuel:', error);
      setSubmitStatus({ type: 'error', message: 'Failed to submit data. Please try again.' });
    } finally {
      // NEW: always release the double-tap lock and the loading screen.
      fuelSubmitLock.current = false;
      setIsLoading(false);
    }
  };

  // -------------------------------------------------------
  // FIX 1: handleDriverCheckbox now correctly handles all
  // three statuses as mutually exclusive options.
  // Previously, 'absent' was never written to state.
  // -------------------------------------------------------
  const handleDriverCheckbox = (driver, type) => {
    setDriverStatus({
      ...driverStatus,
      [driver]: {
        ...driverStatus[driver],
        halfDay: type === 'halfDay' ? !driverStatus[driver].halfDay : false,
        fullDay: type === 'fullDay' ? !driverStatus[driver].fullDay : false,
        absent:  type === 'absent'  ? !driverStatus[driver].absent  : false
      }
    });
  };

  const handleCustomDriverName = (key, name) => {
    setDriverStatus({
      ...driverStatus,
      [key]: {
        ...driverStatus[key],
        name: name
      }
    });
  };

  // OLD: Read the full-size photo into memory (never sent anywhere).
  // NEW: Shrinks it with compressImage so it can be uploaded with the fuel entry.
  const handleFuelPhotoUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const smallPhoto = await compressImage(file);
      setFuelData(prev => ({ ...prev, fuelPhoto: smallPhoto }));
    } catch (err) {
      console.error('Photo error:', err);
      setSubmitStatus({ type: 'error', message: 'Could not read that photo. Try taking it again.' });
    }
  };

  // Submit daily report to Notion
  const submitDailyReport = async (e) => {
    e.preventDefault();
    // NEW: block double taps (a second tap created a duplicate report) and offline submits.
    if (reportSubmitLock.current) return;
    if (!navigator.onLine) {
      setSubmitStatus({ type: 'error', message: OFFLINE_MESSAGE });
      return;
    }
    reportSubmitLock.current = true;
    setIsLoading(true);
    try {
      await submitDailyReportInner();
    } finally {
      reportSubmitLock.current = false;
      setIsLoading(false);
    }
  };

  const submitDailyReportInner = async () => {
    
    const submitterName = isBatchManager ? currentDriver : customDriverName;
    
    // Validate submitter name
    if (!submitterName || submitterName.trim() === '') {
      setSubmitStatus({ type: 'error', message: '❌ Error: Batch manager name is missing. Please log in again.' });
      setIsLoading(false);
      return;
    }
    
    // Validate date
    if (!dailyReportData.date) {
      setSubmitStatus({ type: 'error', message: '❌ Error: Please select a date.' });
      setIsLoading(false);
      return;
    }
    
    // -------------------------------------------------------
    // FIX 2: Build drivers array including absent drivers, and
    // use status strings that match the Notion select options:
    // 'Full Day' | 'Half Day' | 'Absent'
    // Previously, absent drivers were skipped entirely, and
    // the status strings were 'Working (Full Day)' etc. which
    // didn't match the API's VALID_STATUSES list.
    // -------------------------------------------------------
    const drivers = [];
    Object.keys(driverStatus).forEach(key => {
      const status = driverStatus[key];
      const driverName = key.startsWith('Custom') ? status.name : key;
      
      if (driverName && (status.halfDay || status.fullDay || status.absent)) {
        let hours = 0;
        let statusStr = '';

        if (status.fullDay)  { hours = 8; statusStr = 'Full Day'; }
        else if (status.halfDay) { hours = 4; statusStr = 'Half Day'; }
        else if (status.absent)  { hours = 0; statusStr = 'Absent'; }
        
        drivers.push({
          name: driverName,
          status: statusStr,
          hours: hours
        });
      }
    });
    
    const payload = {
      name: submitterName,  // Use logged-in batch manager name
      date: dailyReportData.date,
      yardsOut: dailyReportData.yardsOut ? parseFloat(dailyReportData.yardsOut) : 0,
      tripsOut: dailyReportData.tripsOut ? parseFloat(dailyReportData.tripsOut) : 0,
      drivers: drivers,
      fuelReading: dailyReportData.fuelReading ? parseFloat(dailyReportData.fuelReading) : 0,
      issues: dailyReportData.issues || 'N/A',
      preparedBy: submitterName,
      timestamp: getCentralISOString(),
      // NEW: Plant breakdown data — only sent when the checkbox is checked.
      // OLD: Did not exist.
      // NEW: API will write one row per material (with an amount > 0) to the
      //      Plant Breakdown Material Tracker Notion database.
      plantBreakdown: plantBreakdown,
      plantMaterials: plantBreakdown
        ? plantMaterials.filter(m => m.amount !== '' && parseFloat(m.amount) > 0)
        : []
    };

    console.log('Submitting daily report:', payload); // Debug log

    try {
      const response = await supFetch('https://mileage-tracker-final.vercel.app/api/daily-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const responseData = await response.json();
      console.log('Response:', response.status, responseData); // Debug log

      if (response.ok) {
        // OLD: Always "submitted successfully", even when plant breakdown amounts failed.
        // NEW: Names any materials that didn't save.
        if (responseData.failedMaterials && responseData.failedMaterials.length > 0) {
          setSubmitStatus({ type: 'error', message: `⚠️ ${responseData.message}` });
        } else {
          setSubmitStatus({ type: 'success', message: '✅ Daily report submitted successfully!' });
        }
        
        // Reset form
        setDailyReportData({
          name: '',
          date: getCentralDateString(),
          yardsOut: '',
          tripsOut: '',
          fuelReading: '',
          issues: ''
        });
        
        // -------------------------------------------------------
        // FIX 3: Reset includes absent: false for all drivers.
        // Previously the reset was missing absent entirely.
        // -------------------------------------------------------
        // FIX: Reset now uses dynamic driver list so new drivers appear automatically
        // OLD: Reset was hardcoded with specific driver names
        // NEW: Rebuilt from Notion driver list via buildDriverStatus helper
        setDriverStatus(driverList.length > 0 ? buildDriverStatus(driverList) : {
          'Brent':   { halfDay: false, fullDay: false, absent: false },
          'Matt':    { halfDay: false, fullDay: false, absent: false },
          'Calvin':  { halfDay: false, fullDay: false, absent: false },
          'Jerron':  { halfDay: false, fullDay: false, absent: false },
          'Nic':     { halfDay: false, fullDay: false, absent: false },
          'Drew':    { halfDay: false, fullDay: false, absent: false },
          'Derik':   { halfDay: false, fullDay: false, absent: false },
          'Test':    { halfDay: false, fullDay: false, absent: false },
          'Custom1': { name: '', halfDay: false, fullDay: false, absent: false },
          'Custom2': { name: '', halfDay: false, fullDay: false, absent: false }
        });

        // NEW: Reset plant breakdown state after successful submit.
        // OLD: Did not exist — plant breakdown state was never reset.
        setPlantBreakdown(false);
        setPlantMaterials([
          { name: 'Gravel',    amount: '', type: 'Standard' },
          { name: 'Limestone', amount: '', type: 'Standard' },
          { name: 'MudRock',   amount: '', type: 'Standard' },
          { name: 'Cement',    amount: '', type: 'Standard' }
        ]);
        setNewMaterialName('');
      } else {
        // Show detailed error from backend
        const errorMessage = responseData.error || responseData.message || 'Failed to submit data';
        const errorDetails = responseData.details ? `\n${responseData.details}` : '';
        const errorHint = responseData.hint ? `\n${responseData.hint}` : '';
        setSubmitStatus({ type: 'error', message: `❌ ${errorMessage}${errorDetails}${errorHint}` });
      }
    } catch (error) {
      console.error('Error submitting daily report:', error);
      setSubmitStatus({ type: 'error', message: '❌ Network error. Please check your connection and try again.' });
    }
    setIsLoading(false);
  };

  // Render login screen
  if (!isLoggedIn) {
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Loading...</div>
          </div>
        )}
        <div className="container">
          <div className="login-screen">
            {/* Dark Mode Toggle */}
            <button 
              onClick={toggleDarkMode}
              className="dark-mode-toggle login-dark-toggle"
              title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            >
              {darkMode ? '☀️' : '🌙'}
            </button>
            
            <img src="/mccook-logo.png" alt="McCook Concrete Inc." className="company-logo" />
            <h2>Mileage & Fuel Tracker</h2>
            
            <div className="login-form">
              <label htmlFor="driver-select">Select Your Name:</label>
              <select
                id="driver-select"
                value={currentDriver}
                onChange={(e) => setCurrentDriver(e.target.value)}
                required
              >
                <option value="">-- Select Your Name --</option>
                
                <optgroup label="Batch Managers">
                  {BATCH_MANAGERS.map(manager => (
                    <option key={manager} value={manager}>{manager}</option>
                  ))}
                </optgroup>
                
                <optgroup label="Drivers">
                  {/* NEW: Uses dynamic driver list from Notion if loaded, falls back to DRIVERS constant */}
                  {(driverList.length > 0
                    ? driverList.filter(d => d.active && d.role === 'Driver').sort((a, b) => a.order - b.order).map(d => d.name)
                    : DRIVERS.filter(d => d !== 'Other')
                  ).map(driver => (
                    <option key={driver} value={driver}>{driver}</option>
                  ))}
                  <option value="Other">Other</option>
                </optgroup>
              </select>

              {/* NEW: Supervisor PIN box, shown only for batch managers. */}
              {BATCH_MANAGERS.includes(currentDriver) && (
                <div className="custom-driver-input">
                  <label htmlFor="supervisor-pin">Supervisor PIN:</label>
                  <input
                    id="supervisor-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    value={pinInput}
                    onChange={(e) => { setPinInput(e.target.value); setLoginError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleLogin(); }}
                    placeholder="Enter PIN"
                    className="text-input"
                  />
                </div>
              )}

              {currentDriver === 'Other' && (
                <div className="custom-driver-input">
                  {/* NEW: steer regular drivers away from "Other" — typed names that
                      differ even slightly (e.g. "Mc" vs "Mwc") can't find their open shift. */}
                  <p style={{ fontSize: '13px', color: '#718096', margin: '0 0 6px' }}>
                    Type your name the same way every time. Regular drivers should be added in Manage Drivers.
                  </p>
                  <label htmlFor="custom-driver">Enter Your Name:</label>
                  <input
                    id="custom-driver"
                    type="text"
                    value={customDriverName}
                    onChange={(e) => setCustomDriverName(e.target.value)}
                    placeholder="Enter your name"
                    className="text-input"
                  />
                </div>
              )}

              {loginError && (
                <div className="status-message error">{loginError}</div>
              )}

              <button onClick={handleLogin} className="btn btn-primary">
                Login
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
  
  // Render Supervisor Menu (for batch managers/supervisors only)
  if (trackingMode === 'supervisor-menu') {
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Loading...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <h1>📊 Supervisor Dashboard</h1>
            <p className="user-info">Welcome, {currentDriver}</p>
            <button onClick={handleLogout} className="btn btn-secondary">
              Logout
            </button>
          </div>
          
          <div className="supervisor-menu">
            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setTrackingMode('daily-report');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">📋</div>
              <div className="option-title">Daily Job Report</div>
              <div className="option-description">Submit today's batch and driver info</div>
            </button>
            
            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setTrackingMode('week-at-a-glance');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">📊</div>
              <div className="option-title">Week at a Glance</div>
              <div className="option-description">View all drivers' weekly activity</div>
            </button>
            
            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setTrackingMode('fleet-status');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">🚛</div>
              <div className="option-title">Real-Time Operations</div>
              <div className="option-description">Live fleet status and truck locations</div>
            </button>
            
            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setTrackingMode('edit-entries');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">✏️</div>
              <div className="option-title">Edit Entries</div>
              <div className="option-description">View and correct driver submissions</div>
            </button>
            
            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setTrackingMode('capacity-planning');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">📈</div>
              <div className="option-title">Capacity Planning</div>
              <div className="option-description">MCI at a Glance</div>
            </button>

            <button
              onClick={() => {
                setAnimationClass('slide-in-right');
                setDriverMgmtStatus(null);
                setNewDriverName('');
                setPreviousTrackingMode('supervisor-menu');
                setTrackingMode('manage-drivers');
              }}
              className="supervisor-option-card"
            >
              <div className="option-icon">👥</div>
              <div className="option-title">Manage Drivers</div>
              <div className="option-description">Add or remove drivers from the app</div>
            </button>
          </div>
          
          <div className="dark-mode-toggle">
            <label>
              <input 
                type="checkbox" 
                checked={darkMode} 
                onChange={(e) => setDarkMode(e.target.checked)}
              />
              🌙 Dark Mode
            </label>
          </div>
          
          {!isOnline && (
            <div className="offline-banner">
              {/* OLD: "Offline - You can still use the app. Changes will sync when back online."
                  — nothing ever synced, so offline entries were silently lost.
                  NEW: says plainly that nothing saves until the signal is back. */}
              📵 No signal — entries can't be saved until you're back online.
            </div>
          )}
        </div>
      </div>
    );
  }

  // Week at a Glance View (Supervisor only)
  if (trackingMode === 'week-at-a-glance') {
    return (
      <div className="App">
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={() => {
              setAnimationClass('slide-in-left');
              setTrackingMode('supervisor-menu');
            }} className="btn btn-back">
              ← Back
            </button>
            <button onClick={handleLogout} className="btn btn-secondary">
              Logout
            </button>
          </div>

          <div className="week-container">
            <div className="week-header">
              <h2>📊 Week at a Glance</h2>
              {weekData && (
                <p className="week-date-range">
                  {/* OLD: new Date('YYYY-MM-DD') is midnight UTC, which is the previous evening
                      in Central, so dates showed one day early. NEW: read as local noon. */}
                  {new Date(weekData.startDate + 'T12:00:00').toLocaleDateString()} - {new Date(weekData.endDate + 'T12:00:00').toLocaleDateString()}
                </p>
              )}
            </div>

            {loadingWeekData && (
              <div className="info-message">
                <span className="loading-spinner"></span>
                Loading week data...
              </div>
            )}

            {!loadingWeekData && weekData && weekData.data && weekData.data.length === 0 && (
              <div className="info-message">
                No activity this week yet.
              </div>
            )}

            {!loadingWeekData && weekData && weekData.data && weekData.data.map((driverData, index) => (
              <div key={index} className="driver-card">
                <div className="driver-header">
                  <div className="driver-name">{driverData.driver}</div>
                  <div className="driver-truck">🚛 {driverData.truck}</div>
                </div>

                <div className="week-stats">
                  <div className="stat-box">
                    <div className="stat-label">Total Miles</div>
                    <div className="stat-value highlight">{driverData.totalMiles.toFixed(1)}</div>
                  </div>
                  <div className="stat-box">
                    <div className="stat-label">Fuel Spent</div>
                    <div className="stat-value">${driverData.totalFuelCost.toFixed(2)}</div>
                  </div>
                  <div className="stat-box">
                    <div className="stat-label">Nebraska</div>
                    <div className="stat-value">{driverData.nebraskaMiles.toFixed(1)} mi</div>
                  </div>
                  <div className="stat-box">
                    <div className="stat-label">Kansas</div>
                    <div className="stat-value">{driverData.kansasMiles.toFixed(1)} mi</div>
                  </div>
                </div>

                <div className="daily-breakdown">
                  {Object.entries(driverData.days).map(([date, dayData]) => (
                    <div key={date} className="daily-row">
                      <div className="day-label">
                        {new Date(date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })}
                      </div>
                      <div className="daily-value">
                        {dayData.miles > 0 ? `${dayData.miles.toFixed(1)} mi` : '---'}
                      </div>
                      <div className="daily-value">
                        {dayData.fuelCost > 0 ? `$${dayData.fuelCost.toFixed(2)}` : '---'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Real-Time Operations Board (formerly Fleet Status)
  if (trackingMode === 'fleet-status') {
    const handleRefreshFleet = async () => {
      setLoadingFleetStatus(true);
      try {
        const response = await supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-data?view=fleet-status');
        const data = await response.json();
        if (data.success) {
          setFleetStatus(data);
        }
      } catch (error) {
        console.error('Error fetching fleet status:', error);
      } finally {
        setLoadingFleetStatus(false);
      }
    };

    const getStatusIcon = (status) => {
      switch(status) {
        case 'en-route': return '🟢';
        case 'at-job-site': return '🔵';
        case 'available': return '⚪';
        case 'idle': return '⚫';
        default: return '❓';
      }
    };

    const getStatusLabel = (status) => {
      switch(status) {
        case 'en-route': return 'EN ROUTE TO JOB SITE';
        case 'at-job-site': return 'AT JOB SITE';
        case 'available': return 'AVAILABLE (Back at Plant)';
        case 'idle': return 'IDLE - No Activity Today';
        default: return 'UNKNOWN';
      }
    };

    const getStatusColor = (status) => {
      switch(status) {
        case 'en-route': return '#48bb78';
        case 'at-job-site': return '#4299e1';
        case 'available': return '#cbd5e0';
        case 'idle': return '#718096';
        default: return '#a0aec0';
      }
    };

    return (
      <div className="App">
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={() => {
              setAnimationClass('slide-in-left');
              setTrackingMode('supervisor-menu');
            }} className="btn btn-back">
              ← Back
            </button>
            <button onClick={handleLogout} className="btn btn-secondary">
              Logout
            </button>
          </div>

          <div className="operations-container">
            <div className="operations-header">
              <h2>📍 Real-Time Operations</h2>
              {fleetStatus && (
                <p className="operations-date">
                  {new Date(fleetStatus.date + 'T12:00:00').toLocaleDateString('en-US', { 
                    weekday: 'long', 
                    month: 'short', 
                    day: 'numeric' 
                  })}
                </p>
              )}
            </div>

            {loadingFleetStatus && (
              <div className="info-message">
                <span className="loading-spinner"></span>
                Loading operations data...
              </div>
            )}

            {!loadingFleetStatus && fleetStatus && fleetStatus.grouped && (
              <>
                {/* Summary Stats */}
                <div className="operations-summary">
                  <div className="summary-stat">
                    <span className="summary-label">Active Now</span>
                    <span className="summary-value">{fleetStatus.summary.activeNow}</span>
                  </div>
                  <div className="summary-stat">
                    <span className="summary-label">Completed Today</span>
                    <span className="summary-value">{fleetStatus.summary.completedToday}</span>
                  </div>
                  <div className="summary-stat">
                    <span className="summary-label">Fleet Utilization</span>
                    <span className="summary-value">{fleetStatus.summary.utilization}%</span>
                  </div>
                  <div className="summary-stat">
                    <span className="summary-label">Total Trucks</span>
                    <span className="summary-value">{fleetStatus.summary.totalTrucks}</span>
                  </div>
                </div>

                {/* En Route Section */}
                {fleetStatus.grouped.enRoute.length > 0 && (
                  <div className="operations-section">
                    <h3 className="section-header">
                      🟢 EN ROUTE ({fleetStatus.grouped.enRoute.length})
                    </h3>
                    {fleetStatus.grouped.enRoute.map((truck, idx) => (
                      <div key={idx} className="operations-card en-route">
                        <div className="operations-card-header">
                          <div>
                            <span className="truck-number">🚛 Truck {truck.truck}</span>
                            <span className="driver-name"> - {truck.driver}</span>
                          </div>
                          <span className="status-badge" style={{ backgroundColor: getStatusColor(truck.operationalStatus) }}>
                            {getStatusIcon(truck.operationalStatus)} {getStatusLabel(truck.operationalStatus)}
                          </span>
                        </div>
                        <div className="operations-details">
                          <div className="detail-row">
                            <span className="detail-label">⏱️ Out for:</span>
                            <span className="detail-value">{truck.elapsedTime} (since {truck.startTimeLabel})</span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">📍 Start:</span>
                            <span className="detail-value">{truck.startMileage.toLocaleString()} mi | {truck.currentState}</span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">🕐 Expected back:</span>
                            <span className="detail-value">~{truck.expectedReturn}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* At Job Site Section */}
                {fleetStatus.grouped.atJobSite.length > 0 && (
                  <div className="operations-section">
                    <h3 className="section-header">
                      🔵 AT JOB SITE ({fleetStatus.grouped.atJobSite.length})
                    </h3>
                    {fleetStatus.grouped.atJobSite.map((truck, idx) => (
                      <div key={idx} className="operations-card at-job-site">
                        <div className="operations-card-header">
                          <div>
                            <span className="truck-number">🚛 Truck {truck.truck}</span>
                            <span className="driver-name"> - {truck.driver}</span>
                          </div>
                          <span className="status-badge" style={{ backgroundColor: getStatusColor(truck.operationalStatus) }}>
                            {getStatusIcon(truck.operationalStatus)} {getStatusLabel(truck.operationalStatus)}
                          </span>
                        </div>
                        <div className="operations-details">
                          <div className="detail-row">
                            <span className="detail-label">🏗️ On site:</span>
                            <span className="detail-value">{truck.jobSiteTime} (arrived {truck.jobSiteArrivalLabel})</span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">⏱️ Total trip:</span>
                            <span className="detail-value">{truck.elapsedTime} (since {truck.startTimeLabel})</span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">📍 Start:</span>
                            <span className="detail-value">{truck.startMileage.toLocaleString()} mi | {truck.currentState}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Available Section */}
                {fleetStatus.grouped.available.length > 0 && (
                  <div className="operations-section">
                    <h3 className="section-header">
                      ⚪ AVAILABLE ({fleetStatus.grouped.available.length})
                    </h3>
                    {fleetStatus.grouped.available.map((truck, idx) => (
                      <div key={idx} className="operations-card available">
                        <div className="operations-card-header">
                          <div>
                            <span className="truck-number">🚛 Truck {truck.truck}</span>
                            <span className="driver-name"> - {truck.driver}</span>
                          </div>
                          <span className="status-badge" style={{ backgroundColor: getStatusColor(truck.operationalStatus) }}>
                            {getStatusIcon(truck.operationalStatus)} {getStatusLabel(truck.operationalStatus)}
                          </span>
                        </div>
                        <div className="operations-details">
                          <div className="detail-row">
                            <span className="detail-label">✅ Completed:</span>
                            <span className="detail-value">
                              {truck.endMileage ? 
                                `${(truck.endMileage - truck.startMileage).toFixed(1)} miles` : 
                                'Recently completed'
                              }
                            </span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">📊 Current mileage:</span>
                            <span className="detail-value">{truck.endMileage?.toLocaleString() || truck.startMileage.toLocaleString()} mi</span>
                          </div>
                          <div className="detail-row" style={{ color: '#48bb78', fontWeight: '600' }}>
                            <span>✅ Ready for next assignment</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Idle Section */}
                {fleetStatus.grouped.idle.length > 0 && (
                  <div className="operations-section">
                    <h3 className="section-header warning">
                      ⚫ IDLE ({fleetStatus.grouped.idle.length})
                    </h3>
                    {fleetStatus.grouped.idle.map((truck, idx) => (
                      <div key={idx} className="operations-card idle">
                        <div className="operations-card-header">
                          <div>
                            <span className="truck-number">🚛 Truck {truck.truck}</span>
                          </div>
                          <span className="status-badge" style={{ backgroundColor: getStatusColor(truck.operationalStatus) }}>
                            {getStatusIcon(truck.operationalStatus)} {getStatusLabel(truck.operationalStatus)}
                          </span>
                        </div>
                        <div className="operations-details">
                          <div className="detail-row warning-text">
                            <span className="detail-label">⚠️ Status:</span>
                            <span className="detail-value">No activity today</span>
                          </div>
                          <div className="detail-row">
                            <span className="detail-label">📅 Last used:</span>
                            <span className="detail-value">Check dispatch records</span>
                          </div>
                          <div className="detail-row warning-text">
                            <span style={{ fontWeight: '600' }}>⚠️ Action needed: Check truck availability with dispatch</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ textAlign: 'center', marginTop: '30px' }}>
                  <button 
                    onClick={handleRefreshFleet} 
                    className="refresh-button"
                    disabled={loadingFleetStatus}
                  >
                    {loadingFleetStatus ? (
                      <>
                        <span className="loading-spinner"></span>
                        Refreshing...
                      </>
                    ) : (
                      '🔄 Refresh Operations'
                    )}
                  </button>
                  <p className="fleet-timestamp">
                    Updates every time you refresh. Shifts left open from earlier days are included.
                  </p>
                </div>
              </>
            )}

            {!loadingFleetStatus && (!fleetStatus || !fleetStatus.grouped) && (
              <div className="no-data-message">
                No operations data available. Click refresh to load current status.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Edit Entries View (Supervisor only)
  if (trackingMode === 'edit-entries') {
    const handleEditEntry = (entry, type) => {
      setEditingEntry({ ...entry, type });
      setShowOverrideModal(true);
    };

    const handleSaveOverride = async () => {
      if (!overrideData.supervisorName.trim() || !overrideData.reason.trim()) {
        alert('Supervisor name and reason are required!');
        return;
      }

      if (Object.keys(overrideData.changes).length === 0) {
        alert('No changes to save!');
        return;
      }

      try {
        const response = await supFetch('https://mileage-tracker-final.vercel.app/api/supervisor-override', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            entryId: editingEntry.id,
            entryType: editingEntry.type,
            changes: overrideData.changes,
            supervisorName: overrideData.supervisorName,
            reason: overrideData.reason,
            originalDriver: editingEntry.driver,
            originalTruck: editingEntry.truck,
            originalDate: editingEntry.date
          }),
        });

        const data = await response.json();

        if (data.success) {
          // OLD: always said "logged" — even though no log row ever saved (wrong column name).
          // NEW: says when the change log didn't save.
          alert(data.logFailures
            ? `⚠️ Entry updated, but ${data.logFailures} change-log row(s) did not save.`
            : `✅ Entry updated! ${data.changesCount} change(s) logged.`);
          setShowOverrideModal(false);
          setEditingEntry(null);
          setOverrideData({ supervisorName: '', reason: '', changes: {} });
          // Refresh entries
          setTrackingMode('supervisor-menu');
          setTimeout(() => setTrackingMode('edit-entries'), 100);
        } else {
          throw new Error(data.message || data.error || 'Failed to update');
        }
      } catch (error) {
        console.error('Error saving override:', error);
        alert(`❌ Failed to save changes. ${error.message || 'Please try again.'}`);
      }
    };

    return (
      <div className="App">
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={() => {
              setAnimationClass('slide-in-left');
              setTrackingMode('supervisor-menu');
            }} className="btn btn-back">
              ← Back
            </button>
            <button onClick={handleLogout} className="btn btn-secondary">
              Logout
            </button>
          </div>

          <div className="week-container">
            <div className="week-header">
              <h2>✏️ Edit Entries</h2>
              <p className="week-date-range">All Historical Entries</p>
            </div>

            {loadingEntries && (
              <div className="info-message">
                <span className="loading-spinner"></span>
                Loading entries...
              </div>
            )}

            {!loadingEntries && !recentEntries && (
              <div className="info-message" style={{ color: '#e53e3e', borderColor: '#e53e3e', background: '#fff5f5' }}>
                ❌ Failed to load entries. Check your Vercel environment variables (NOTION_MILEAGE_DB_ID, NOTION_FUEL_DB_ID) and try again.
              </div>
            )}

            {!loadingEntries && recentEntries && (
              <>
                {/* Mileage Entries */}
                <h3 style={{ marginTop: '30px', marginBottom: '15px', color: '#2d3748' }}>📍 Mileage Entries</h3>
                {recentEntries.mileage.length === 0 ? (
                  <p style={{ color: '#718096', textAlign: 'center', padding: '20px' }}>No mileage entries found.</p>
                ) : (
                  <div className="entries-list">
                    {recentEntries.mileage.map((entry) => (
                      <div key={entry.id} className="entry-card">
                        <div className="entry-header">
                          <span className="entry-driver">{entry.driver}</span>
                          <span className="entry-truck">🚛 {entry.truck}</span>
                        </div>
                        <div className="entry-details">
                          <div className="entry-row">
                            <span>Date:</span>
                            <span>{new Date(entry.date).toLocaleDateString()}</span>
                          </div>
                          <div className="entry-row">
                            <span>State:</span>
                            <span>{entry.state}</span>
                          </div>
                          <div className="entry-row">
                            <span>Start:</span>
                            <span>{(entry.mileageStart || 0).toFixed(1)}</span>
                          </div>
                          <div className="entry-row">
                            <span>End:</span>
                            <span>{entry.mileageEnd > 0 ? (entry.mileageEnd || 0).toFixed(1) : 'Incomplete'}</span>
                          </div>
                          <div className="entry-row">
                            <span>Total:</span>
                            <span className="entry-highlight">{(entry.totalMiles || 0).toFixed(1)} mi</span>
                          </div>
                        </div>
                        <button 
                          onClick={() => handleEditEntry(entry, 'mileage')}
                          className="btn-edit-entry"
                        >
                          ✏️ Edit
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Fuel Entries */}
                <h3 style={{ marginTop: '30px', marginBottom: '15px', color: '#2d3748' }}>⛽ Fuel Entries</h3>
                {recentEntries.fuel.length === 0 ? (
                  <p style={{ color: '#718096', textAlign: 'center', padding: '20px' }}>No fuel entries found.</p>
                ) : (
                  <div className="entries-list">
                    {recentEntries.fuel.map((entry) => (
                      <div key={entry.id} className="entry-card">
                        <div className="entry-header">
                          <span className="entry-driver">{entry.driver}</span>
                          <span className="entry-truck">🚛 {entry.truck}</span>
                        </div>
                        <div className="entry-details">
                          <div className="entry-row">
                            <span>Date:</span>
                            <span>{new Date(entry.date).toLocaleDateString()}</span>
                          </div>
                          <div className="entry-row">
                            <span>State:</span>
                            <span>{entry.state}</span>
                          </div>
                          <div className="entry-row">
                            <span>Gallons:</span>
                            <span>{(entry.gallons || 0).toFixed(2)}</span>
                          </div>
                          <div className="entry-row">
                            <span>Cost:</span>
                            <span className="entry-highlight">${(entry.cost || 0).toFixed(2)}</span>
                          </div>
                          {entry.location && (
                            <div className="entry-row">
                              <span>Location:</span>
                              <span>{entry.location}</span>
                            </div>
                          )}
                        </div>
                        <button 
                          onClick={() => handleEditEntry(entry, 'fuel')}
                          className="btn-edit-entry"
                        >
                          ✏️ Edit
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Override Modal */}
          {showOverrideModal && editingEntry && (
            <div className="modal-overlay">
              <div className="modal-content override-modal">
                <h2>🔐 Supervisor Override</h2>
                <p style={{ color: '#718096', marginBottom: '20px' }}>
                  Editing {editingEntry.type} entry for {editingEntry.driver} ({editingEntry.truck})
                </p>

                {/* Edit Fields */}
                <div className="override-edit-section">
                  <h3>Edit Values:</h3>
                  
                  {editingEntry.type === 'mileage' ? (
                    <>
                      <div className="form-group">
                        <label>Mileage Start:</label>
                        <input
                          type="number"
                          step="0.1"
                          defaultValue={editingEntry.mileageStart}
                          onChange={(e) => {
                            if (parseFloat(e.target.value) !== editingEntry.mileageStart) {
                              setOverrideData({
                                ...overrideData,
                                changes: {
                                  ...overrideData.changes,
                                  'Mileage Start': {
                                    oldValue: editingEntry.mileageStart,
                                    newValue: e.target.value,
                                    propertyType: 'number'
                                  }
                                }
                              });
                            }
                          }}
                          className="text-input"
                        />
                      </div>
                      <div className="form-group">
                        <label>Mileage End:</label>
                        {/* NEW: entering an ending mileage now also closes an open shift. */}
                        {editingEntry.status && editingEntry.status !== 'Done' && (
                          <small style={{ color: '#718096', display: 'block', marginBottom: '4px' }}>
                            This shift is still open. Saving an ending mileage will close it.
                          </small>
                        )}
                        <input
                          type="number"
                          step="0.1"
                          defaultValue={editingEntry.mileageEnd}
                          onChange={(e) => {
                            if (parseFloat(e.target.value) !== editingEntry.mileageEnd) {
                              setOverrideData({
                                ...overrideData,
                                changes: {
                                  ...overrideData.changes,
                                  'Mileage End': {
                                    oldValue: editingEntry.mileageEnd,
                                    newValue: e.target.value,
                                    propertyType: 'number'
                                  }
                                }
                              });
                            }
                          }}
                          className="text-input"
                        />
                      </div>
                      <div className="form-group">
                        <label>State:</label>
                        <select
                          defaultValue={editingEntry.state}
                          onChange={(e) => {
                            if (e.target.value !== editingEntry.state) {
                              setOverrideData({
                                ...overrideData,
                                changes: {
                                  ...overrideData.changes,
                                  'State': {
                                    oldValue: editingEntry.state,
                                    newValue: e.target.value,
                                    propertyType: 'select'
                                  }
                                }
                              });
                            }
                          }}
                          className="select-input"
                        >
                          {STATES.map(state => (
                            <option key={state} value={state}>{state}</option>
                          ))}
                        </select>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="form-group">
                        <label>Gallons:</label>
                        <input
                          type="number"
                          step="0.01"
                          defaultValue={editingEntry.gallons}
                          onChange={(e) => {
                            if (parseFloat(e.target.value) !== editingEntry.gallons) {
                              setOverrideData({
                                ...overrideData,
                                changes: {
                                  ...overrideData.changes,
                                  'Gallons': {
                                    oldValue: editingEntry.gallons,
                                    newValue: e.target.value,
                                    propertyType: 'number'
                                  }
                                }
                              });
                            }
                          }}
                          className="text-input"
                        />
                      </div>
                      <div className="form-group">
                        <label>Total Cost:</label>
                        <input
                          type="number"
                          step="0.01"
                          defaultValue={editingEntry.cost}
                          onChange={(e) => {
                            if (parseFloat(e.target.value) !== editingEntry.cost) {
                              setOverrideData({
                                ...overrideData,
                                changes: {
                                  ...overrideData.changes,
                                  'Total Cost': {
                                    oldValue: editingEntry.cost,
                                    newValue: e.target.value,
                                    propertyType: 'number'
                                  }
                                }
                              });
                            }
                          }}
                          className="text-input"
                        />
                      </div>
                    </>
                  )}
                </div>

                {/* Required: Supervisor Name & Reason */}
                <div className="override-required-section">
                  <h3 style={{ color: '#e53e3e', marginBottom: '10px' }}>⚠️ Required Information:</h3>
                  
                  <div className="form-group">
                    <label>Your Name: *</label>
                    <input
                      type="text"
                      value={overrideData.supervisorName}
                      onChange={(e) => setOverrideData({...overrideData, supervisorName: e.target.value})}
                      placeholder="Enter your full name"
                      required
                      className="text-input"
                    />
                  </div>

                  <div className="form-group">
                    <label>Reason for Override: *</label>
                    <textarea
                      value={overrideData.reason}
                      onChange={(e) => setOverrideData({...overrideData, reason: e.target.value})}
                      placeholder="Explain why you're making this change..."
                      required
                      rows="3"
                      className="textarea-input"
                    />
                  </div>
                </div>

                {/* Buttons */}
                <div className="modal-buttons">
                  <button 
                    onClick={handleSaveOverride}
                    className="btn btn-primary"
                  >
                    💾 Save Changes
                  </button>
                  <button 
                    onClick={() => {
                      setShowOverrideModal(false);
                      setEditingEntry(null);
                      setOverrideData({ supervisorName: '', reason: '', changes: {} });
                    }}
                    className="btn btn-secondary"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
  
  // Render Capacity Planning screen
  if (trackingMode === 'capacity-planning') {
    const quarters = {
      'q1-2026': { label: 'Q1 2026', start: '2026-01-01', end: '2026-03-31' },
      'q2-2026': { label: 'Q2 2026', start: '2026-04-01', end: '2026-06-30' },
      'q3-2026': { label: 'Q3 2026', start: '2026-07-01', end: '2026-09-30' },
      'q4-2026': { label: 'Q4 2026', start: '2026-10-01', end: '2026-12-31' },
      'q1-2025': { label: 'Q1 2025', start: '2025-01-01', end: '2025-03-31' },
      'q4-2025': { label: 'Q4 2025', start: '2025-10-01', end: '2025-12-31' }
    };
    
    const currentQuarter = quarters[selectedQuarter];
    
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Loading...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={handleBack} className="btn btn-back">
              ← Back
            </button>
            <h1>📈 Capacity Planning</h1>
            <p className="user-info">{currentQuarter.label}</p>
          </div>
          
          {/* Quarter Filter */}
          <div className="capacity-filters">
            <div className="quarter-selector">
              {Object.keys(quarters).map(qId => (
                <button
                  key={qId}
                  onClick={() => setSelectedQuarter(qId)}
                  className={`quarter-btn ${selectedQuarter === qId ? 'active' : ''}`}
                >
                  {quarters[qId].label}
                </button>
              ))}
            </div>
            
            <div className="view-toggle">
              <button
                onClick={() => setShowCapacityTable(false)}
                className={`toggle-btn ${!showCapacityTable ? 'active' : ''}`}
              >
                📊 Chart
              </button>
              <button
                onClick={() => setShowCapacityTable(true)}
                className={`toggle-btn ${showCapacityTable ? 'active' : ''}`}
              >
                📋 Table
              </button>
            </div>
          </div>
          
          {loadingCapacityData && (
            <div className="loading-message">
              Loading capacity data...
            </div>
          )}
          
          {!loadingCapacityData && capacityData && (
            <>
              {/* KPI Cards */}
              <div className="capacity-kpis">
                <div className="kpi-card">
                  <div className="kpi-label">Avg Daily Loads</div>
                  <div className="kpi-value">{capacityData.summary.avgDailyLoads}</div>
                  <div className="kpi-trend">
                    {capacityData.summary.trendPercent > 0 ? '↗️' : '↘️'} {Math.abs(capacityData.summary.trendPercent)}%
                  </div>
                </div>
                
                <div className="kpi-card">
                  <div className="kpi-label">Concrete Delivered</div>
                  <div className="kpi-value">{capacityData.summary.totalConcreteYards || 0}</div>
                  <div className="kpi-sub">yards total</div>
                </div>
                
                <div className="kpi-card">
                  <div className="kpi-label">Peak Day</div>
                  <div className="kpi-value">{capacityData.summary.peakDay.loads}</div>
                  <div className="kpi-sub">loads</div>
                </div>
                
                <div className="kpi-card">
                  <div className="kpi-label">Utilization</div>
                  <div className="kpi-value">{capacityData.summary.avgUtilization}%</div>
                  <div className={`kpi-status ${capacityData.summary.avgUtilization >= 85 ? 'warning' : 'good'}`}>
                    {capacityData.summary.avgUtilization >= 85 ? '⚠️ High' : '✅ Good'}
                  </div>
                </div>
                
                <div className="kpi-card">
                  <div className="kpi-label">Avg Daily Yards</div>
                  <div className="kpi-value">{capacityData.summary.avgDailyYards || 0}</div>
                  <div className="kpi-sub">yards per day</div>
                </div>
              </div>
              
              {/* Chart or Table View */}
              {!showCapacityTable ? (
                <>
                  <div className="capacity-chart-container">
                    <canvas id="capacityChart" style={{ maxHeight: '400px' }}></canvas>
                  </div>
                  
                  <div className="capacity-chart-container" style={{ marginTop: '20px' }}>
                    <canvas id="concreteChart" style={{ maxHeight: '400px' }}></canvas>
                  </div>
                </>
              ) : (
                <div className="capacity-table-container">
                  <table className="capacity-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Loads</th>
                        <th>Concrete (yds)</th>
                        <th>Max Capacity</th>
                        <th>Utilization</th>
                        <th>Trucks Active</th>
                      </tr>
                    </thead>
                    <tbody>
                      {capacityData.dailyData.map(day => (
                        <tr key={day.date}>
                          <td>{new Date(day.date).toLocaleDateString()}</td>
                          <td>{day.loads}</td>
                          <td>{day.concreteYards || 0}</td>
                          <td>{day.maxCapacity}</td>
                          <td>
                            <span className={day.utilizationPercent >= 85 ? 'util-high' : 'util-normal'}>
                              {day.utilizationPercent}%
                            </span>
                          </td>
                          <td>{day.trucksActive} of {capacityData.summary.totalTrucks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              
              {/* Insights & Recommendations */}
              <div className="capacity-insights">
                <h3>💡 Insights & Recommendations</h3>
                {capacityData.summary.avgUtilization >= 90 && (
                  <div className="insight-card alert">
                    <strong>⚠️ High Capacity Alert:</strong> Fleet operating at {capacityData.summary.avgUtilization}% capacity. 
                    Consider hiring additional truck if trend continues.
                  </div>
                )}
                {capacityData.summary.avgUtilization >= 80 && capacityData.summary.avgUtilization < 90 && (
                  <div className="insight-card warning">
                    <strong>📊 Monitor Capacity:</strong> Fleet at {capacityData.summary.avgUtilization}% capacity. 
                    Watch for continued growth before expanding.
                  </div>
                )}
                {capacityData.summary.avgUtilization < 65 && (
                  <div className="insight-card info">
                    <strong>✅ Good Capacity:</strong> Fleet at {capacityData.summary.avgUtilization}% capacity. 
                    Comfortable operating range with room for growth.
                  </div>
                )}
                {capacityData.summary.trendPercent > 10 && (
                  <div className="insight-card info">
                    <strong>📈 Growing Demand:</strong> Load volume increased {capacityData.summary.trendPercent}% during this period. 
                    Continue monitoring for expansion opportunities.
                  </div>
                )}
              </div>
              
              {/* Export Buttons */}
              <div className="capacity-actions">
                <button className="btn btn-secondary">
                  📄 Export CSV
                </button>
                <button className="btn btn-secondary">
                  📋 Export to Notion
                </button>
                <button className="btn btn-primary">
                  📸 Save Snapshot
                </button>
              </div>
            </>
          )}
          
          {!loadingCapacityData && !capacityData && (
            <div className="no-data-message">
              No data available for {currentQuarter.label}. 
              Make sure mileage entries have been submitted for this period.
            </div>
          )}
        </div>
      </div>
    );
  }

  // Manage Drivers Screen (Supervisor only)
  // Allows batch manager to add, remove, and toggle drivers
  // for both the mileage login and the daily batch report.
  if (trackingMode === 'manage-drivers') {
    const handleToggleDriver = async (driver, field) => {
      const newValue = !driver[field];
      // Optimistic update
      setDriverList(prev => prev.map(d =>
        d.id === driver.id ? { ...d, [field]: newValue } : d
      ));
      try {
        const response = await supFetch('https://mileage-tracker-final.vercel.app/api/manage-drivers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update-driver',
            driverId: driver.id,
            [field === 'active' ? 'active' : 'inBatchReport']: newValue
          })
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.error);
        setDriverMgmtStatus({ type: 'success', message: `✅ ${driver.name} updated` });
      } catch (error) {
        // Revert on failure
        setDriverList(prev => prev.map(d =>
          d.id === driver.id ? { ...d, [field]: !newValue } : d
        ));
        setDriverMgmtStatus({ type: 'error', message: `❌ Failed to update ${driver.name}` });
      }
    };

    const handleAddDriver = async () => {
      if (!newDriverName.trim()) {
        setDriverMgmtStatus({ type: 'error', message: '❌ Please enter a driver name' });
        return;
      }
      const trimmedName = newDriverName.trim();
      if (driverList.some(d => d.name.toLowerCase() === trimmedName.toLowerCase())) {
        setDriverMgmtStatus({ type: 'error', message: `❌ ${trimmedName} already exists` });
        return;
      }
      try {
        const response = await supFetch('https://mileage-tracker-final.vercel.app/api/manage-drivers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'add-driver',
            name: trimmedName,
            active: true,
            inBatchReport: newDriverRole === 'Driver',
            role: newDriverRole,
            order: driverList.length + 1
          })
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.error);
        setDriverList(prev => [...prev, data.driver]);
        setNewDriverName('');
        setNewDriverRole('Driver');
        setDriverMgmtStatus({ type: 'success', message: `✅ ${trimmedName} added successfully` });
      } catch (error) {
        setDriverMgmtStatus({ type: 'error', message: `❌ Failed to add driver: ${error.message}` });
      }
    };

    const handleRemoveDriver = async (driver) => {
      if (!window.confirm(`Remove ${driver.name} from the app? This can be undone in Notion.`)) return;
      // Optimistic update
      setDriverList(prev => prev.filter(d => d.id !== driver.id));
      try {
        const response = await supFetch('https://mileage-tracker-final.vercel.app/api/manage-drivers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'remove-driver', driverId: driver.id })
        });
        const data = await response.json();
        if (!data.success) throw new Error(data.error);
        setDriverMgmtStatus({ type: 'success', message: `✅ ${driver.name} removed` });
      } catch (error) {
        // Revert on failure
        setDriverList(prev => [...prev, driver].sort((a, b) => a.order - b.order));
        setDriverMgmtStatus({ type: 'error', message: `❌ Failed to remove ${driver.name}` });
      }
    };

    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Saving...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={() => {
              setAnimationClass('slide-in-left');
              setTrackingMode(previousTrackingMode || 'supervisor-menu');
            }} className="btn btn-back">
              ← Back
            </button>
            <button onClick={handleLogout} className="btn btn-secondary">Logout</button>
          </div>

          <h2 style={{ marginBottom: '8px' }}>👥 Manage Drivers</h2>
          <p style={{ color: '#718096', marginBottom: '24px', fontSize: '14px' }}>
            Changes take effect immediately across all devices.
          </p>

          {driverMgmtStatus && (
            <div className={`status-message ${driverMgmtStatus.type}`} style={{ marginBottom: '20px' }}>
              {driverMgmtStatus.message}
            </div>
          )}

          {/* Column headers */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '1fr 90px 90px 44px',
            gap: '8px',
            padding: '0 12px 8px',
            fontWeight: '700',
            fontSize: '12px',
            color: '#718096',
            textTransform: 'uppercase',
            letterSpacing: '0.5px'
          }}>
            <span>Driver</span>
            <span style={{ textAlign: 'center' }}>Login</span>
            <span style={{ textAlign: 'center' }}>Report</span>
            <span></span>
          </div>

          {/* Driver rows */}
          {driverList.map(driver => (
            <div key={driver.id} style={{
              display: 'grid',
              gridTemplateColumns: '1fr 90px 90px 44px',
              gap: '8px',
              alignItems: 'center',
              padding: '12px',
              marginBottom: '8px',
              background: darkMode ? '#374151' : '#f7fafc',
              border: `2px solid ${darkMode ? '#4a5568' : '#e2e8f0'}`,
              borderRadius: '10px'
            }}>
              {/* Name + Role badge */}
              <div>
                <span style={{ fontWeight: '600', color: darkMode ? '#e2e8f0' : '#2d3748' }}>
                  {driver.name}
                </span>
                <span style={{
                  marginLeft: '8px',
                  fontSize: '11px',
                  padding: '2px 8px',
                  borderRadius: '10px',
                  background: driver.role === 'Batch Manager' ? '#FFF4D6' : driver.role === 'Test' ? '#e2e8f0' : '#e6f7ff',
                  color: driver.role === 'Batch Manager' ? '#FF7E26' : driver.role === 'Test' ? '#718096' : '#1890ff',
                  fontWeight: '600'
                }}>
                  {driver.role}
                </span>
              </div>

              {/* Active toggle (Login dropdown) */}
              <div style={{ textAlign: 'center' }}>
                <button
                  onClick={() => handleToggleDriver(driver, 'active')}
                  style={{
                    width: '52px', height: '28px',
                    borderRadius: '14px',
                    border: 'none',
                    cursor: 'pointer',
                    background: driver.active ? '#48bb78' : '#cbd5e0',
                    transition: 'background 0.2s',
                    position: 'relative'
                  }}
                  title={driver.active ? 'Active — click to deactivate' : 'Inactive — click to activate'}
                >
                  <span style={{
                    position: 'absolute',
                    top: '4px',
                    left: driver.active ? '28px' : '4px',
                    width: '20px', height: '20px',
                    background: 'white',
                    borderRadius: '50%',
                    transition: 'left 0.2s',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
                  }} />
                </button>
              </div>

              {/* In Batch Report toggle */}
              <div style={{ textAlign: 'center' }}>
                <button
                  onClick={() => handleToggleDriver(driver, 'inBatchReport')}
                  style={{
                    width: '52px', height: '28px',
                    borderRadius: '14px',
                    border: 'none',
                    cursor: 'pointer',
                    background: driver.inBatchReport ? '#FF7E26' : '#cbd5e0',
                    transition: 'background 0.2s',
                    position: 'relative'
                  }}
                  title={driver.inBatchReport ? 'In report — click to remove' : 'Not in report — click to add'}
                >
                  <span style={{
                    position: 'absolute',
                    top: '4px',
                    left: driver.inBatchReport ? '28px' : '4px',
                    width: '20px', height: '20px',
                    background: 'white',
                    borderRadius: '50%',
                    transition: 'left 0.2s',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
                  }} />
                </button>
              </div>

              {/* Remove button */}
              <button
                onClick={() => handleRemoveDriver(driver)}
                style={{
                  width: '36px', height: '36px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#fed7d7',
                  color: '#c53030',
                  fontSize: '16px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
                title="Remove driver"
              >
                ✕
              </button>
            </div>
          ))}

          {/* Legend */}
          <div style={{ fontSize: '12px', color: '#718096', padding: '4px 12px 20px', display: 'flex', gap: '16px' }}>
            <span>🟢 <strong>Login</strong> = shows in driver login dropdown</span>
            <span>🟠 <strong>Report</strong> = shows in daily batch report</span>
          </div>

          {/* Add New Driver */}
          <div style={{
            background: darkMode ? '#2d3748' : '#ffffff',
            border: `2px solid #FF7E26`,
            borderRadius: '12px',
            padding: '20px',
            marginTop: '8px'
          }}>
            <h3 style={{ color: '#FF7E26', marginBottom: '16px', fontSize: '18px' }}>+ Add New Driver</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <input
                type="text"
                value={newDriverName}
                onChange={(e) => setNewDriverName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddDriver()}
                placeholder="Enter driver name..."
                className="text-input"
              />
              <select
                value={newDriverRole}
                onChange={(e) => setNewDriverRole(e.target.value)}
                className="select-input"
              >
                <option value="Driver">Driver</option>
                <option value="Batch Manager">Batch Manager</option>
                <option value="Test">Test</option>
              </select>
              <button
                onClick={handleAddDriver}
                className="btn btn-primary"
              >
                Add Driver
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render truck selection screen (skip for batch managers)
  if (!selectedTruck && !isBatchManager) {
    const displayName = currentDriver === 'Other' ? customDriverName : currentDriver;
    return (
      <div className="App">
        <div className={`container ${animationClass}`}>
          <div className="header">
            <h1>Select Truck</h1>
            <p className="user-info">Driver: {displayName}</p>
            <div style={{ display: 'flex', gap: '10px' }}>
              <button 
                onClick={toggleDarkMode}
                className="dark-mode-toggle"
                title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
              >
                {darkMode ? '☀️ Light' : '🌙 Dark'}
              </button>
              <button onClick={handleLogout} className="btn btn-secondary">
                Logout
              </button>
            </div>
          </div>

          <div className="truck-grid">
            {TRUCKS.map(truck => (
              <button
                key={truck}
                onClick={() => handleTruckSelect(truck)}
                className="truck-card"
              >
                <div className="truck-icon">🚛</div>
                <div className="truck-name">{truck}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }
  
  // Render pre-trip checklist (before mode selection)
  if (showPreTripChecklist) {
    const displayName = currentDriver === 'Other' ? customDriverName : currentDriver;
    const today = new Date();
    const dayOfWeek = today.getDay();
    const isFriday = dayOfWeek === 5;
    
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Submitting...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={() => {
              setShowPreTripChecklist(false);
              setSelectedTruck('');
            }} className="btn btn-back">
              ← Back
            </button>
            <h1>Pre-Trip Inspection</h1>
            <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
          </div>

          <div className="pretrip-container">
            <div className="pretrip-header">
              <h2>🔍 Daily Safety Checklist</h2>
              <p style={{ marginBottom: '10px' }}>Check any boxes below if you find issues</p>
              <p style={{ color: '#FF7E26', fontWeight: '600' }}>✅ If everything looks good, just click "All Good - No Issues"</p>
            </div>

            <div className="pretrip-checklist">
              <div className="checklist-section">
                <h3>Vehicle Inspection (Check box if issue found)</h3>
                
                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.tires}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, tires: e.target.checked})}
                  />
                  <span>Tires (pressure, tread, damage)</span>
                </label>

                <label className={`pretrip-item ${isFriday ? 'required-friday' : ''}`}>
                  <input
                    type="checkbox"
                    checked={preTripChecklist.oilLevel}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, oilLevel: e.target.checked})}
                  />
                  <span>Oil Level {isFriday && <strong style={{color: '#FF7E26'}}>(Check on Fridays)</strong>}</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.beltsHoses}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, beltsHoses: e.target.checked})}
                  />
                  <span>Belts & Hoses</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.mirrors}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, mirrors: e.target.checked})}
                  />
                  <span>Mirrors (clean, adjusted)</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.windshieldWipers}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, windshieldWipers: e.target.checked})}
                  />
                  <span>Windshield Wipers</span>
                </label>
              </div>

              <div className="checklist-section">
                <h3>Lights & Signals (Check box if issue found)</h3>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.lights}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, lights: e.target.checked})}
                  />
                  <span>Running Lights</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.headlights}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, headlights: e.target.checked})}
                  />
                  <span>Headlights (high & low beam)</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.brakeLights}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, brakeLights: e.target.checked})}
                  />
                  <span>Brake Lights</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.turnSignals}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, turnSignals: e.target.checked})}
                  />
                  <span>Turn Signals</span>
                </label>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.hazardLights}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, hazardLights: e.target.checked})}
                  />
                  <span>Hazard Lights</span>
                </label>
              </div>

              <div className="checklist-section">
                <h3>Safety Equipment (Check box if issue found)</h3>

                <label className="pretrip-item">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.safetyEquipment}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, safetyEquipment: e.target.checked})}
                  />
                  <span>Fire Extinguisher, Flares, Cones</span>
                </label>
              </div>

              <div className="checklist-section">
                <h3>Trailer (if attached)</h3>

                <label className="pretrip-item trailer-checkbox">
                  <input
                    type="checkbox"
                    checked={preTripChecklist.hasTrailer}
                    onChange={(e) => setPreTripChecklist({...preTripChecklist, hasTrailer: e.target.checked})}
                  />
                  <span><strong>Truck has trailer attached</strong></span>
                </label>

                {preTripChecklist.hasTrailer && (
                  <>
                    <label className="pretrip-item trailer-item">
                      <input
                        type="checkbox"
                        checked={preTripChecklist.coupler}
                        onChange={(e) => setPreTripChecklist({...preTripChecklist, coupler: e.target.checked})}
                      />
                      <span>Coupler (secure, locked)</span>
                    </label>

                    <label className="pretrip-item trailer-item">
                      <input
                        type="checkbox"
                        checked={preTripChecklist.safetyChains}
                        onChange={(e) => setPreTripChecklist({...preTripChecklist, safetyChains: e.target.checked})}
                      />
                      <span>Safety Chains (attached, not dragging)</span>
                    </label>
                  </>
                )}
              </div>

              <div className="checklist-section">
                <h3>Issues or Notes (Optional)</h3>
                <textarea
                  value={preTripChecklist.issues}
                  onChange={(e) => setPreTripChecklist({...preTripChecklist, issues: e.target.value})}
                  placeholder="Note any issues found during inspection..."
                  rows="3"
                  className="textarea-input"
                  style={{width: '100%', marginTop: '10px'}}
                />
              </div>
            </div>

            <div className="pretrip-buttons">
              <button 
                onClick={handleAllGood}
                className="btn btn-success btn-all-good"
              >
                ✅ All Good - No Issues
              </button>
              <button 
                onClick={submitPreTripChecklist}
                className="btn btn-primary"
              >
                Submit (Issues Noted)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render tracking mode selection
  if (!trackingMode) {
    const displayName = currentDriver === 'Other' ? customDriverName : currentDriver;
    return (
      <div className="App">
        <div className={`container ${animationClass}`}>
          <div className="header">
            <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
              <button onClick={handleBack} className="btn btn-back">
                ← Back
              </button>
              <button 
                onClick={toggleDarkMode}
                className="dark-mode-toggle"
                title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
              >
                {darkMode ? '☀️ Light' : '🌙 Dark'}
              </button>
            </div>
            <h1>Select Tracking Mode</h1>
            <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
          </div>

          <div className="mode-selection">
            <button
              onClick={() => handleModeSelect('mileage')}
              className="mode-card"
            >
              <div className="mode-icon">📍</div>
              <h2>Track Mileage</h2>
              <p>Record trip mileage by state</p>
            </button>

            <button
              onClick={() => handleModeSelect('fuel')}
              className="mode-card"
            >
              <div className="mode-icon">⛽</div>
              <h2>Track Fuel</h2>
              <p>Record fuel purchases</p>
            </button>

            {isBatchManager && (
              <button 
                onClick={() => handleModeSelect('daily-report')} 
                className="mode-card"
              >
                <div className="mode-icon">📋</div>
                <h2>Daily Report</h2>
                <p>Submit batch manager daily report</p>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Render mileage tracking form
  if (trackingMode === 'mileage') {
    const displayName = currentDriver === 'Other' ? customDriverName : currentDriver;
    const totalMiles = mileageData.mileageEnd && mileageData.mileageStart 
      ? parseFloat(mileageData.mileageEnd) - parseFloat(mileageData.mileageStart)
      : 0;

    // Show completion screen after successful submission
    if (showCompletionScreen && completionData) {
      // Group trips by state
      const tripsByState = {};
      let overallStart = null;
      let overallEnd = null;
      
      if (completionData.trips && completionData.trips.length > 0) {
        completionData.trips.forEach(trip => {
          const tripState = trip.startState || trip.state || 'Unknown';
          if (!tripsByState[tripState]) {
            tripsByState[tripState] = [];
          }
          tripsByState[tripState].push(trip);
          
          const tripStart = trip.mileageStart ?? trip.startMileage ?? 0;
          const tripEnd   = trip.mileageEnd   ?? trip.endMileage   ?? 0;

          // Track overall start and end
          if (overallStart === null || tripStart < overallStart) {
            overallStart = tripStart;
          }
          if (overallEnd === null || tripEnd > overallEnd) {
            overallEnd = tripEnd;
          }
        });
      }
      
      return (
        <div className="App">
          <div className={`container ${animationClass}`}>
            <div className="completion-screen">
              <div className="completion-icon">✅</div>
              <h1>Shift Completed!</h1>
              <p className="completion-message">Your mileage has been successfully recorded.</p>
              
              <div className="completion-summary">
                <h3>Trip Summary</h3>
                <div className="summary-row">
                  <span className="summary-label">Driver:</span>
                  <span className="summary-value">{completionData.driver}</span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Truck:</span>
                  <span className="summary-value">{completionData.truck}</span>
                </div>
                <div className="summary-row">
                  <span className="summary-label">Date:</span>
                  <span className="summary-value">{new Date(completionData.date).toLocaleDateString()}</span>
                </div>
                
                {/* Show breakdown by state */}
                {Object.keys(tripsByState).length > 0 && (
                  <>
                    <div className="state-breakdown-header">State Breakdown:</div>
                    {Object.keys(tripsByState).map(state => {
                      const stateTrips = tripsByState[state];
                      const stateMiles = stateTrips.reduce((sum, trip) => {
                        const s = trip.mileageStart ?? trip.startMileage ?? 0;
                        const e = trip.mileageEnd   ?? trip.endMileage   ?? 0;
                        const miles = trip.totalMiles !== undefined ? trip.totalMiles : (e - s);
                        return sum + miles;
                      }, 0);
                      const stateStart = Math.min(...stateTrips.map(t => t.mileageStart ?? t.startMileage ?? 0));
                      const stateEnd   = Math.max(...stateTrips.map(t => t.mileageEnd   ?? t.endMileage   ?? 0));
                      
                      return (
                        <div key={state} className="state-section">
                          <div className="state-header">📍 {state}</div>
                          <div className="summary-row state-detail">
                            <span className="summary-label">Start:</span>
                            <span className="summary-value">{stateStart.toFixed(1)}</span>
                          </div>
                          <div className="summary-row state-detail">
                            <span className="summary-label">End:</span>
                            <span className="summary-value">{stateEnd.toFixed(1)}</span>
                          </div>
                          <div className="summary-row state-detail state-miles">
                            <span className="summary-label">Miles:</span>
                            <span className="summary-value">{stateMiles.toFixed(1)} mi</span>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
                
                <div className="summary-row total">
                  <span className="summary-label">Total Miles:</span>
                  <span className="summary-value">{completionData.totalMiles.toFixed(1)} miles</span>
                </div>
              </div>

              <button 
                onClick={() => {
                  setShowCompletionScreen(false);
                  setCompletionData(null);
                  setTrackingMode(null);
                  setAnimationClass('slide-in-left');
                }}
                className="btn btn-primary btn-large"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Submitting...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={handleBack} className="btn btn-back">
              ← Back
            </button>
            <h1>{incompleteEntry ? 'Complete Shift' : 'Start Shift'}</h1>
            <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
          </div>

          {checkingIncomplete && (
            <div className="info-message">
              Checking for incomplete entries...
            </div>
          )}

          {incompleteEntry && (
            <div className="incomplete-entry-notice">
              📍 <strong>Active Shift Found</strong>
              {/* OLD: new Date(incompleteEntry.createdTime) — createdTime was never set,
                  so this showed "Invalid Date". NEW: shift date + saved start clock time. */}
              <p>Started: {incompleteEntry.date}{incompleteEntry.startTime ? ` at ${new Date(incompleteEntry.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}` : ''}</p>
              {incompleteEntry.truck && <p>Truck: {incompleteEntry.truck}</p>}
              <p>Starting Mileage: {incompleteEntry.mileageStart}</p>
              <p>State: {incompleteEntry.state}</p>
            </div>
          )}

          {checkingLocation && (
            <div className="info-message">
              🌍 Checking your location...
            </div>
          )}

          {detectedStateCrossing && !showCrossStateModal && (
            <div className="gps-detection-notice">
              📍 <strong>State Crossing Detected!</strong>
              <p>GPS shows you're now in <strong>{newState}</strong></p>
              <p>Your shift started in <strong>{incompleteEntry.state}</strong></p>
              <p>Click "Cross State Line" below to split your shift.</p>
            </div>
          )}

          {gpsPermission === 'denied' && incompleteEntry && (
            <div className="gps-permission-notice">
              ℹ️ <strong>Location Permission Needed</strong>
              <p>Enable location access to auto-detect state crossings.</p>
              <p>You can still use the "Cross State Line" button manually.</p>
            </div>
          )}

          {incompleteEntry && !showCrossStateModal && (
            <button 
              type="button"
              onClick={() => {
                setShowCrossStateModal(true);
                // Set the opposite state as default
                setNewState(incompleteEntry.state === 'Nebraska' ? 'Kansas' : 'Nebraska');
              }}
              className="btn btn-secondary"
              style={{ marginBottom: '20px', width: '100%' }}
            >
              🚗 Cross State Line
            </button>
          )}
          
          {/* Job Site Timing Buttons */}
          {/* OLD: incompleteEntry && showJobSiteButtons — showJobSiteButtons was only true
              right after starting a shift, so drivers who reopened the app never saw these.
              NEW: shown whenever a shift is open. */}
          {incompleteEntry && (
            <div style={{ marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {!jobSiteArrivalTime && (
                <button
                  type="button"
                  onClick={handleArrivedOnJobSite}
                  className="btn btn-info"
                  style={{ width: '100%' }}
                >
                  🏗️ Arrived on Job Site
                </button>
              )}
              
              {jobSiteArrivalTime && !jobSiteDepartureTime && (
                <div>
                  <div style={{ 
                    background: '#e6f7ff', 
                    border: '2px solid #1890ff', 
                    padding: '10px', 
                    borderRadius: '8px',
                    marginBottom: '10px',
                    textAlign: 'center'
                  }}>
                    <span style={{ color: '#1890ff', fontWeight: '600' }}>
                      ⏱️ On Job Site Since: {formatCentralTime(jobSiteArrivalTime)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleLeavingJobSite}
                    className="btn btn-warning"
                    style={{ width: '100%' }}
                  >
                    🚪 Leaving Job Site
                  </button>
                </div>
              )}
              
              {jobSiteArrivalTime && jobSiteDepartureTime && (
                <div style={{ 
                  background: '#f6ffed', 
                  border: '2px solid #52c41a', 
                  padding: '10px', 
                  borderRadius: '8px',
                  textAlign: 'center'
                }}>
                  <span style={{ color: '#52c41a', fontWeight: '600' }}>
                    ✅ Job Site Time Recorded
                  </span>
                </div>
              )}
            </div>
          )}

          {showCrossStateModal && (
            <div className="cross-state-modal">
              <h3>{detectedStateCrossing ? '📍 GPS Detected State Crossing' : 'Crossing State Line'}</h3>
              <p>You're leaving <strong>{incompleteEntry.state}</strong></p>
              {detectedStateCrossing && (
                <p style={{ color: '#2196f3', fontWeight: 600 }}>
                  GPS detected you're now in {newState}
                </p>
              )}
              
              <form onSubmit={handleCrossStateLine} className="tracking-form">
                <div className="form-group">
                  <label htmlFor="cross-mileage">Current Odometer Reading:</label>
                  <input
                    id="cross-mileage"
                    type="number"
                    inputMode="decimal"
                    step="0.1"
                    value={crossStateMileage}
                    onChange={(e) => setCrossStateMileage(e.target.value)}
                    placeholder="Enter current mileage"
                    required
                    autoFocus
                    className="text-input"
                  />
                  <small style={{ color: '#718096', marginTop: '5px', display: 'block' }}>
                    Must be greater than {incompleteEntry.mileageStart}
                  </small>
                </div>

                <div className="form-group">
                  <label htmlFor="new-state">Entering State:</label>
                  <select
                    id="new-state"
                    value={newState}
                    onChange={(e) => setNewState(e.target.value)}
                    required
                    className="select-input"
                  >
                    {STATES.map(state => (
                      <option key={state} value={state}>{state}</option>
                    ))}
                  </select>
                </div>

                <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                  <button type="submit" className="btn btn-primary" style={{ flex: 1 }}>
                    Confirm State Crossing
                  </button>
                  <button 
                    type="button" 
                    onClick={() => {
                      setShowCrossStateModal(false);
                      setCrossStateMileage('');
                      setDetectedStateCrossing(false);
                    }}
                    className="btn btn-secondary" 
                    style={{ flex: 1 }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            </div>
          )}

          {!showCrossStateModal && (
            <form onSubmit={submitMileageData} className="tracking-form">
            
            {/* Smart Mileage Validation Alert */}
            {mileageAlert && (
              <div className={`mileage-alert ${mileageAlert.type}`}>
                {mileageAlert.message}
                {mileageAlert.type === 'warning' && (
                  <div style={{ marginTop: '10px' }}>
                    <button 
                      type="button"
                      onClick={() => setMileageAlert(null)}
                      style={{ 
                        background: '#FF7E26', 
                        color: 'white', 
                        border: 'none', 
                        padding: '8px 16px', 
                        borderRadius: '6px',
                        cursor: 'pointer',
                        marginRight: '10px',
                        fontWeight: '600'
                      }}
                    >
                      ✓ Numbers are Correct
                    </button>
                    <button 
                      type="button"
                      onClick={() => {
                        setMileageData({...mileageData, mileageEnd: ''});
                        setMileageAlert(null);
                      }}
                      style={{ 
                        background: '#cbd5e0', 
                        color: '#2d3748', 
                        border: 'none', 
                        padding: '8px 16px', 
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontWeight: '600'
                      }}
                    >
                      Let Me Fix It
                    </button>
                  </div>
                )}
              </div>
            )}
            
            <div className="form-group">
              <label htmlFor="mileage-date">Date:</label>
              <input
                id="mileage-date"
                type="date"
                value={mileageData.date}
                onChange={(e) => setMileageData({...mileageData, date: e.target.value})}
                required
                disabled={!!incompleteEntry}
                className="text-input"
              />
            </div>

            <div className="form-group">
              <label htmlFor="mileage-state">State:</label>
              <select
                id="mileage-state"
                value={mileageData.state}
                onChange={(e) => setMileageData({...mileageData, state: e.target.value})}
                required
                disabled={!!incompleteEntry}
                className="select-input"
              >
                {STATES.map(state => (
                  <option key={state} value={state}>{state}</option>
                ))}
              </select>
            </div>

            {!incompleteEntry && (
              <div className="form-group">
                <label htmlFor="mileage-start">Starting Mileage:</label>
                <input
                  id="mileage-start"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={mileageData.mileageStart}
                  onChange={(e) => setMileageData({...mileageData, mileageStart: e.target.value})}
                  placeholder="Enter starting odometer reading"
                  required
                  className="text-input"
                />
                {/* NEW: Show a note if the value was pre-populated from last shift */}
                {/* OLD: No note was shown — field was always blank */}
                {lastTruckMileage && mileageData.mileageStart === lastTruckMileage.toString() && (
                  <small style={{ color: '#38a169', fontWeight: '600', marginTop: '4px', display: 'block' }}>
                    ✅ Pre-filled from last shift — verify and adjust if needed
                  </small>
                )}
              </div>
            )}

            {incompleteEntry && (
              <div className="form-group">
                <label htmlFor="mileage-end">Ending Mileage:</label>
                <input
                  id="mileage-end"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  value={mileageData.mileageEnd}
                  onChange={(e) => {
                    setMileageData({...mileageData, mileageEnd: e.target.value});
                    
                    // Validate mileage as user types
                    if (e.target.value && mileageData.mileageStart) {
                      const alert = validateMileage(mileageData.mileageStart, e.target.value, 'trip');
                      setMileageAlert(alert);
                    } else {
                      setMileageAlert(null);
                    }
                  }}
                  placeholder="Enter ending odometer reading"
                  required
                  className="text-input"
                />
              </div>
            )}

            {totalMiles > 0 && (
              <div className="calculation-display">
                <strong>Total Miles:</strong> {totalMiles.toFixed(1)} miles
              </div>
            )}

            {/* NEW: disabled while a mileage error is showing (see validateMileage). */}
            <button type="submit" className="btn btn-primary btn-submit" disabled={isLoading || (mileageAlert && mileageAlert.type === 'error')}>
              {incompleteEntry ? 'Complete Shift' : 'Start Shift'}
            </button>

            {submitStatus && (
              <div className={`status-message ${submitStatus.type}`}>
                {submitStatus.message}
              </div>
            )}
          </form>
          )}
        </div>
      </div>
    );
  }

  // Render fuel tracking form
  if (trackingMode === 'fuel') {
    const displayName = currentDriver === 'Other' ? customDriverName : currentDriver;
    const isSemi = selectedTruck === 'Green Semi';
    const costPerGallon = isSemi && fuelData.gallons && fuelData.cost
      ? (parseFloat(fuelData.cost) / parseFloat(fuelData.gallons)).toFixed(2)
      : 0;

    // -------------------------------------------------------
    // STEP 1: End-of-day question screen
    // Only shown when driver has an active shift.
    // If no active shift, skip straight to simplified form.
    // OLD: No question asked — always showed full form with odometer
    // NEW: Asks once, then shows the right form for the situation
    // -------------------------------------------------------
    // NEW: While the app checks for an open shift, show a short wait screen.
    // OLD: The full form flashed first, and a quick driver could submit before the
    //      "Last fuel stop of the day?" question had a chance to appear.
    if (fuelEndOfDay === null && checkingIncomplete && !incompleteEntry) {
      return (
        <div className="App">
          <div className={`container ${animationClass}`}>
            <div className="header">
              <button onClick={handleBack} className="btn btn-back">← Back</button>
              <h1>Track Fuel</h1>
              <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
            </div>
            <div className="info-message">Checking for your open shift...</div>
          </div>
        </div>
      );
    }

    if (fuelEndOfDay === null && incompleteEntry) {
      return (
        <div className="App">
          <div className={`container ${animationClass}`}>
            <div className="header">
              <button onClick={handleBack} className="btn btn-back">← Back</button>
              <h1>Track Fuel</h1>
              <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
            </div>

            <div style={{ textAlign: 'center', padding: '30px 10px' }}>
              <div style={{ fontSize: '72px', marginBottom: '20px' }}>⛽</div>
              <h2 style={{ color: darkMode ? '#e2e8f0' : '#2d3748', marginBottom: '12px' }}>
                Last fuel stop of the day?
              </h2>
              <p style={{ color: '#718096', fontSize: '16px', marginBottom: '40px', lineHeight: '1.5' }}>
                This helps us know whether to close out your shift after fueling.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '400px', margin: '0 auto' }}>
                <button
                  onClick={() => setFuelEndOfDay(true)}
                  className="btn btn-primary"
                  style={{ padding: '20px', fontSize: '18px' }}
                >
                  ✅ Yes — ending my day
                </button>
                <button
                  onClick={() => setFuelEndOfDay(false)}
                  className="btn btn-secondary"
                  style={{ padding: '20px', fontSize: '18px' }}
                >
                  🚛 No — still driving
                </button>
              </div>

              <p style={{ color: '#a0aec0', fontSize: '13px', marginTop: '30px' }}>
                Active shift started: {incompleteEntry.date} | Start mileage: {incompleteEntry.mileageStart}
              </p>
            </div>
          </div>
        </div>
      );
    }

    // -------------------------------------------------------
    // STEP 2A: Mid-shift fuel form (simplified)
    // Only gallons + cost/location for semi. No odometer, no state.
    // OLD: Always asked for odometer — drivers couldn't remember mid-shift start
    // NEW: Skips odometer entirely for mid-shift stops
    // -------------------------------------------------------
    if (fuelEndOfDay === false) {
      return (
        <div className="App">
          {isLoading && (
            <div className="loading-overlay">
              <div className="loading-spinner"></div>
              <div className="loading-text">Submitting...</div>
            </div>
          )}
          <div className={`container ${animationClass}`}>
            <div className="header">
              <button onClick={() => setFuelEndOfDay(null)} className="btn btn-back">← Back</button>
              <h1>Mid-Shift Fuel Stop</h1>
              <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
            </div>

            <div style={{
              background: '#e3f2fd',
              border: '2px solid #2196f3',
              borderRadius: '10px',
              padding: '12px 16px',
              marginBottom: '20px',
              fontSize: '14px',
              color: '#0d47a1'
            }}>
              🚛 Mid-shift stop — just log your gallons. Mileage stays open.
            </div>

            <form onSubmit={submitFuelData} className="tracking-form">
              <div className="form-group">
                <label htmlFor="fuel-date">Date:</label>
                <input
                  id="fuel-date"
                  type="date"
                  value={fuelData.date}
                  onChange={(e) => setFuelData({...fuelData, date: e.target.value})}
                  required
                  className="text-input"
                />
              </div>

              {/* OLD: Mid-shift fuel screen had no State field (only Date, Gallons, and
                  Green Semi cost/location).
                  NEW: State dropdown, pre-filled with the active shift's state.
                  WHY: Mid-shift fuel entries were saved with no state, breaking the
                  fuel-by-state totals needed for IFTA quarterly reports. */}
              <div className="form-group">
                <label htmlFor="fuel-state-midshift">State:</label>
                <select
                  id="fuel-state-midshift"
                  value={fuelData.state}
                  onChange={(e) => setFuelData({...fuelData, state: e.target.value})}
                  required
                  className="select-input"
                >
                  {STATES.map(state => (
                    <option key={state} value={state}>{state}</option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="fuel-gallons">{isSemi ? 'Gallons Purchased:' : 'Gallons Filled:'}</label>
                <input
                  id="fuel-gallons"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  value={fuelData.gallons}
                  onChange={(e) => setFuelData({...fuelData, gallons: e.target.value})}
                  placeholder="Enter gallons"
                  required
                  className="text-input"
                />
              </div>

              {isSemi && (
                <>
                  <div className="form-group">
                    <label htmlFor="fuel-cost">Total Cost ($):</label>
                    <input
                      id="fuel-cost"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      value={fuelData.cost}
                      onChange={(e) => setFuelData({...fuelData, cost: e.target.value})}
                      placeholder="Enter total cost"
                      required
                      className="text-input"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="fuel-location">Location (Optional):</label>
                    <input
                      id="fuel-location"
                      type="text"
                      value={fuelData.location}
                      onChange={(e) => setFuelData({...fuelData, location: e.target.value})}
                      placeholder="e.g., Shell - McCook"
                      className="text-input"
                    />
                  </div>
                  <div className="form-group">
                    <label htmlFor="fuel-photo">Receipt Photo (Optional):</label>
                    <input
                      id="fuel-photo"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleFuelPhotoUpload}
                      className="file-input"
                    />
                    {fuelData.fuelPhoto && <p className="file-preview">✅ Photo attached</p>}
                  </div>
                  {costPerGallon > 0 && (
                    <div className="calculation-display">
                      <strong>Price per Gallon:</strong> ${costPerGallon}
                    </div>
                  )}
                </>
              )}

              <button type="submit" className="btn btn-primary btn-submit" disabled={isLoading}>
                Log Fuel Stop
              </button>

              {submitStatus && (
                <div className={`status-message ${submitStatus.type}`}>
                  {submitStatus.message}
                </div>
              )}
            </form>
          </div>
        </div>
      );
    }

    // -------------------------------------------------------
    // STEP 2B: End-of-day fuel form OR no-active-shift form
    // Full form: odometer (pre-filled) + gallons + cost/location
    // After submit routes to Complete Shift screen.
    // OLD: Odometer was always blank or had to be recalled from memory
    // NEW: Pre-filled from shift start mileage — driver just confirms
    // -------------------------------------------------------
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Submitting...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={fuelEndOfDay === true ? () => setFuelEndOfDay(null) : handleBack} className="btn btn-back">
              ← Back
            </button>
            <h1>{fuelEndOfDay === true ? 'End of Day Fuel' : 'Track Fuel'}</h1>
            <p className="user-info">Driver: {displayName} | Truck: {selectedTruck}</p>
          </div>

          {fuelEndOfDay === true && (
            <div style={{
              background: '#e8f5e9',
              border: '2px solid #48bb78',
              borderRadius: '10px',
              padding: '12px 16px',
              marginBottom: '20px',
              fontSize: '14px',
              color: '#22543d'
            }}>
              ✅ End of day — after submitting fuel, you'll confirm your ending mileage.
            </div>
          )}

          <form onSubmit={submitFuelData} className="tracking-form">
            <div className="form-group">
              <label htmlFor="fuel-date">Date:</label>
              <input
                id="fuel-date"
                type="date"
                value={fuelData.date}
                onChange={(e) => setFuelData({...fuelData, date: e.target.value})}
                required
                className="text-input"
              />
            </div>

            <div className="form-group">
              <label htmlFor="fuel-state">State:</label>
              <select
                id="fuel-state"
                value={fuelData.state}
                onChange={(e) => setFuelData({...fuelData, state: e.target.value})}
                required
                className="select-input"
              >
                {STATES.map(state => (
                  <option key={state} value={state}>{state}</option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="fuel-odometer">Current Odometer Reading:</label>
              <input
                id="fuel-odometer"
                type="number"
                inputMode="decimal"
                step="0.1"
                value={fuelData.odometer}
                onChange={(e) => setFuelData({...fuelData, odometer: e.target.value})}
                placeholder="Enter current odometer reading"
                required
                className="text-input"
              />
              {/* OLD: "Pre-filled from your shift" note when the box held the shift's
                  START mileage. NEW: with an open shift the box is empty and we show the
                  start mileage as a reference; with no shift, note the pre-fill. */}
              {incompleteEntry && (
                <small style={{ color: '#718096', marginTop: '4px', display: 'block' }}>
                  Your shift started at {incompleteEntry.mileageStart} — enter what the odometer shows now.
                </small>
              )}
              {!incompleteEntry && lastTruckMileage && fuelData.odometer === lastTruckMileage.toString() && (
                <small style={{ color: '#38a169', fontWeight: '600', marginTop: '4px', display: 'block' }}>
                  ✅ Pre-filled from this truck's last shift — verify and adjust if needed
                </small>
              )}
            </div>

            <div className="form-group">
              <label htmlFor="fuel-gallons">{isSemi ? 'Gallons Purchased:' : 'Gallons Filled:'}</label>
              <input
                id="fuel-gallons"
                type="number"
                inputMode="decimal"
                step="0.01"
                value={fuelData.gallons}
                onChange={(e) => setFuelData({...fuelData, gallons: e.target.value})}
                placeholder="Enter gallons"
                required
                className="text-input"
              />
            </div>

            {isSemi && (
              <>
                <div className="form-group">
                  <label htmlFor="fuel-cost">Total Cost ($):</label>
                  <input
                    id="fuel-cost"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    value={fuelData.cost}
                    onChange={(e) => setFuelData({...fuelData, cost: e.target.value})}
                    placeholder="Enter total cost"
                    required
                    className="text-input"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="fuel-location">Location (Optional):</label>
                  <input
                    id="fuel-location"
                    type="text"
                    value={fuelData.location}
                    onChange={(e) => setFuelData({...fuelData, location: e.target.value})}
                    placeholder="e.g., Shell - McCook"
                    className="text-input"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="fuel-photo">Receipt Photo (Optional):</label>
                  <input
                    id="fuel-photo"
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleFuelPhotoUpload}
                    className="file-input"
                  />
                  {fuelData.fuelPhoto && <p className="file-preview">✅ Photo attached</p>}
                </div>
                {costPerGallon > 0 && (
                  <div className="calculation-display">
                    <strong>Price per Gallon:</strong> ${costPerGallon}
                  </div>
                )}
              </>
            )}

            <button type="submit" className="btn btn-primary btn-submit" disabled={isLoading}>
              {fuelEndOfDay === true ? 'Submit & Close Shift →' : 'Submit Fuel Data'}
            </button>

            {submitStatus && (
              <div className={`status-message ${submitStatus.type}`}>
                {submitStatus.message}
              </div>
            )}
          </form>
        </div>
      </div>
    );
  }

  // Daily Report form
  if (trackingMode === 'daily-report') {
    // NEW: Use dynamic driver list from Notion if loaded, fall back to hardcoded list
    // OLD: predefinedDrivers was always the hardcoded array
    // NEW: Now reflects whatever the batch manager has set in Manage Drivers
    const predefinedDrivers = driverList.length > 0
      ? driverList.filter(d => d.inBatchReport).sort((a, b) => a.order - b.order).map(d => d.name)
      : ['Brent', 'Matt', 'Calvin', 'Jerron', 'Nic', 'Drew', 'Derik', 'Test'];
    const customDrivers = ['Custom1', 'Custom2'];
    
    return (
      <div className="App">
        {isLoading && (
          <div className="loading-overlay">
            <div className="loading-spinner"></div>
            <div className="loading-text">Submitting...</div>
          </div>
        )}
        <div className={`container ${animationClass}`}>
          <div className="header">
            <button onClick={handleBack} className="btn-back">← Back</button>
            <button onClick={handleLogout} className="btn-logout">Logout</button>
          </div>

          <h2>📋 MCI Daily Tab Sheet</h2>
          <p className="subtitle">Prepared by: {currentDriver}</p>

          <form onSubmit={submitDailyReport} className="tracking-form daily-report-form">
            <div className="form-group">
              <label htmlFor="report-name">Batch Manager:</label>
              <input
                id="report-name"
                type="text"
                value={currentDriver === 'Other' ? customDriverName : currentDriver}
                readOnly
                className="text-input"
                style={{ backgroundColor: '#f7fafc', cursor: 'not-allowed' }}
              />
            </div>

            <div className="form-group">
              <label htmlFor="report-date">Date:</label>
              <input
                id="report-date"
                type="date"
                value={dailyReportData.date}
                onChange={(e) => setDailyReportData({...dailyReportData, date: e.target.value})}
                required
                className="date-input"
              />
            </div>

            <div className="form-row">
              <div className="form-group">
                <label htmlFor="yards-out">Yards Out:</label>
                <input
                  id="yards-out"
                  type="number"
                  step="0.01"
                  value={dailyReportData.yardsOut}
                  onChange={(e) => setDailyReportData({...dailyReportData, yardsOut: e.target.value})}
                  placeholder="e.g., 4"
                  required
                  className="number-input"
                />
              </div>

              <div className="form-group">
                <label htmlFor="trips-out">Trips Out:</label>
                <input
                  id="trips-out"
                  type="number"
                  value={dailyReportData.tripsOut}
                  onChange={(e) => setDailyReportData({...dailyReportData, tripsOut: e.target.value})}
                  placeholder="e.g., 1"
                  required
                  className="number-input"
                />
              </div>
            </div>

            <div className="drivers-section">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                <h3 style={{ margin: 0 }}>Drivers:</h3>
                {/* NEW: Quick link to Manage Drivers screen from within the batch report */}
                {/* OLD: No way to edit the driver roster from the batch report */}
                {/* NEW: Batch manager can add/remove drivers without leaving the supervisor flow */}
                <button
                  type="button"
                  onClick={() => {
                    setAnimationClass('slide-in-right');
                    setDriverMgmtStatus(null);
                    setNewDriverName('');
                    setPreviousTrackingMode('daily-report');
                    setTrackingMode('manage-drivers');
                  }}
                  style={{
                    background: 'transparent',
                    border: '2px solid #FF7E26',
                    color: '#FF7E26',
                    borderRadius: '8px',
                    padding: '6px 14px',
                    fontSize: '13px',
                    fontWeight: '600',
                    cursor: 'pointer'
                  }}
                >
                  ✏️ Edit Roster
                </button>
              </div>
              
              {predefinedDrivers.map(driver => (
                <div key={driver} className="driver-row">
                  <span className="driver-name">{driver}</span>
                  <div className="driver-checkboxes">
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[driver].halfDay}
                        onChange={() => handleDriverCheckbox(driver, 'halfDay')}
                      />
                      <span>Half Day</span>
                    </label>
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[driver].fullDay}
                        onChange={() => handleDriverCheckbox(driver, 'fullDay')}
                      />
                      <span>Full Day</span>
                    </label>
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[driver].absent}
                        onChange={() => handleDriverCheckbox(driver, 'absent')}
                      />
                      <span>Absent</span>
                    </label>
                  </div>
                </div>
              ))}

              {customDrivers.map(key => (
                <div key={key} className="driver-row custom-driver">
                  <input
                    type="text"
                    value={driverStatus[key].name}
                    onChange={(e) => handleCustomDriverName(key, e.target.value)}
                    placeholder="Other driver name..."
                    className="custom-driver-input"
                  />
                  <div className="driver-checkboxes">
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[key].halfDay}
                        onChange={() => handleDriverCheckbox(key, 'halfDay')}
                        disabled={!driverStatus[key].name}
                      />
                      <span>Half Day</span>
                    </label>
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[key].fullDay}
                        onChange={() => handleDriverCheckbox(key, 'fullDay')}
                        disabled={!driverStatus[key].name}
                      />
                      <span>Full Day</span>
                    </label>
                    <label className="checkbox-container">
                      <input
                        type="checkbox"
                        checked={driverStatus[key].absent}
                        onChange={() => handleDriverCheckbox(key, 'absent')}
                        disabled={!driverStatus[key].name}
                      />
                      <span>Absent</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="form-group">
              <label htmlFor="fuel-reading">End of Day Fuel Tank Reading:</label>
              <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                <input
                  id="fuel-reading"
                  type="number"
                  step="0.1"
                  value={dailyReportData.fuelReading}
                  onChange={(e) => setDailyReportData({...dailyReportData, fuelReading: e.target.value})}
                  placeholder="e.g., 14642"
                  className="number-input"
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  onClick={() => setDailyReportData({...dailyReportData, fuelReading: '0'})}
                  className="btn btn-secondary"
                  style={{ 
                    padding: '8px 16px',
                    fontSize: '14px',
                    whiteSpace: 'nowrap'
                  }}
                >
                  No Reading
                </button>
              </div>
              <small style={{ color: '#718096', fontSize: '12px', display: 'block', marginTop: '5px' }}>
                Click "No Reading" if this data is not available
              </small>
            </div>

            <div className="form-group">
              <label htmlFor="issues">Issues (Optional):</label>
              <textarea
                id="issues"
                value={dailyReportData.issues}
                onChange={(e) => setDailyReportData({...dailyReportData, issues: e.target.value})}
                placeholder="Enter any issues or leave blank for N/A"
                rows="4"
                className="textarea-input"
              />
            </div>

            {/* -------------------------------------------------------
                PLANT BREAKDOWN SECTION
                NEW: Batch manager can optionally log material amounts used
                     at the plant. Only visible when the checkbox is checked.
                OLD: Did not exist — no plant material data was collected.
                ------------------------------------------------------- */}
            <div className="form-group">
              <label className="checkbox-container" style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={plantBreakdown}
                  onChange={(e) => setPlantBreakdown(e.target.checked)}
                />
                <span>🪨 Plant Breakdown</span>
              </label>
              <small style={{ color: '#718096', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                Check to log material amounts used at the plant today.
              </small>
            </div>

            {plantBreakdown && (
              <div className="form-group" style={{ background: 'var(--card-bg, #f7fafc)', border: '1px solid var(--border-color, #e2e8f0)', borderRadius: '8px', padding: '16px' }}>
                <h4 style={{ margin: '0 0 12px 0', fontSize: '15px', fontWeight: 600 }}>Plant Material Amounts</h4>

                {/* Standard + custom materials */}
                {plantMaterials.map((mat, idx) => (
                  <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                    <label style={{ flex: '0 0 110px', fontSize: '14px', fontWeight: mat.type === 'Custom' ? 500 : 400 }}>
                      {mat.name}{mat.type === 'Custom' && <span style={{ color: '#e67e22', marginLeft: '4px', fontSize: '11px' }}>custom</span>}
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min="0"
                      value={mat.amount}
                      onChange={(e) => {
                        const updated = [...plantMaterials];
                        updated[idx] = { ...updated[idx], amount: e.target.value };
                        setPlantMaterials(updated);
                      }}
                      placeholder="0.00"
                      className="number-input"
                      style={{ flex: 1, maxWidth: '140px' }}
                    />
                    {mat.type === 'Custom' && (
                      <button
                        type="button"
                        onClick={() => setPlantMaterials(plantMaterials.filter((_, i) => i !== idx))}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#e53e3e', fontSize: '18px', lineHeight: 1 }}
                        title="Remove"
                      >×</button>
                    )}
                  </div>
                ))}

                {/* Add custom material */}
                <div style={{ display: 'flex', gap: '8px', marginTop: '14px', alignItems: 'center' }}>
                  <input
                    type="text"
                    value={newMaterialName}
                    onChange={(e) => setNewMaterialName(e.target.value)}
                    placeholder="New material name..."
                    className="custom-driver-input"
                    style={{ flex: 1 }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = newMaterialName.trim();
                        if (trimmed) {
                          setPlantMaterials([...plantMaterials, { name: trimmed, amount: '', type: 'Custom' }]);
                          setNewMaterialName('');
                        }
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ padding: '8px 14px', fontSize: '13px', whiteSpace: 'nowrap' }}
                    onClick={() => {
                      const trimmed = newMaterialName.trim();
                      if (trimmed) {
                        setPlantMaterials([...plantMaterials, { name: trimmed, amount: '', type: 'Custom' }]);
                        setNewMaterialName('');
                      }
                    }}
                  >+ Add Material</button>
                </div>
              </div>
            )}

            <button type="submit" className="btn btn-primary btn-submit">
              Submit Daily Report
            </button>

            {submitStatus && (
              <div className={`status-message ${submitStatus.type}`}>
                {submitStatus.message}
              </div>
            )}
          </form>
        </div>
      </div>
    );
  }

  return null;
}

export default App;
