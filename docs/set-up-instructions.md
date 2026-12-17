Use the check-in URL and personal code supplied by the frame administrator. Replace the example URL and `YOUR-CODE` in the steps below.

These 2 shortcuts will send your town & country to your group's Family Frame once a day at 7am.

## 1. Shortcut

1. Open **Shortcuts**, tap **+** and name it **Family Frame**.
2. Add **Get Current Location**.
3. Add **Get Contents of URL** with this URL:

   ```
   https://smart-frame.YOUR-SUBDOMAIN.workers.dev/checkin
   ```

4. Tap the arrow on that action and set **Method** to **POST**.
5. Under **Headers**, add key `Authorization` with value `Bearer YOUR-CODE` (Bearer, one space, your code).
6. Under **Request Body**, add two **Text** fields:
   - key `town`, value Current Location → **City**
   - key `country`, value Current Location → **Region**

   For each value, tap **Current Location** above the keyboard, then tap the blue bubble and pick City or Region.
   
   Tap play and allow location and network access. You should see your town/ country in a JSON. 

## 2. Automation

1. Tap the **Automation** tab, then **+**, then **Time of Day**.
2. Set **07:00**.
3. Select the blue arrow beside the time, set Repeat to **Every Day**.
4. Make sure Automation is toggled on.
5. Type **Run Shortcut** in the search bar.
6. Select **Family Frame** (or whatever you called the Location shortcut).

