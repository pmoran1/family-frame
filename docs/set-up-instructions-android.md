# Send Family Frame check-ins from an Android phone

Ask the frame administrator for your personal check-in code and the deployment’s URL ending in `/checkin`. This guide sets up one check-in a day at 07:00 local time. The phone looks up its town and country from its location and sends those two fields to Family Frame.

## Install Automate

1. Install **Automate** by LlamaLab from Google Play. Grant location access and choose **Allow all the time** in Android’s app permissions so the flow can run when the phone is locked. [Automate on Google Play](https://play.google.com/store/apps/details?id=com.llamalab.automate)
2. In Android’s app settings for Automate, allow background battery use. Depending on the phone, choose **Unrestricted**, **Don’t optimise**, or add Automate to **Never sleeping apps**.
3. In Automate’s settings, enable **Run on system startup** so the flow resumes after a phone restart.

## Build the flow

Tap **+** to create a flow and name it **Family Frame**. Add these blocks after **Flow beginning**.

| Block | Settings |
| --- | --- |
| **Time await** | Set the time to **07:00** (`25200` seconds after midnight in expression mode), enable **Wake up**, and leave the date and time zone fields at their defaults. |
| **Location get** | Set **Proceed** to **Maybe immediately** and **Maximum fix age** to `0`. Set the latitude and longitude output variables to `lat` and `lon`. |
| **Geocoding reverse** | Set **Latitude** to `lat`, **Longitude** to `lon`, and **Language** to `en`. Set **Locality name** to the output variable `town` and **Country name** to `country`. |
| **HTTP request** | Set **Request URL** to the URL the administrator gave you, **Request method** to **POST**, and **Request content type** to `application/json`. Set the **Response status code** output variable to `status`. |
| **Log append** | Set **Message** to the expression `"Family Frame check-in HTTP " ++ status`. |

In **Geocoding reverse**, use **fx** next to the latitude and longitude fields to enter the variable names. Enter `en` as text in constant mode. In **HTTP request**, use **fx** to enter these expressions. Replace `YOUR-CODE` with your own code.

| Field | Expression |
| --- | --- |
| **Request content body** | `jsonEncode({"town": town, "country": country})` |
| **Request headers** | `{"Authorization": "Bearer YOUR-CODE"}` |

Connect the blocks in the order shown. Use the **YES** path from **Time await** and **Geocoding reverse** for the next block. Connect **Geocoding reverse → NO** and **Log append → OK** back to **Time await** so the flow waits for the next day. [Reverse geocoding](https://llamalab.com/automate/doc/block/geocoding_reverse.html) · [HTTP request](https://llamalab.com/automate/doc/block/http_request.html) · [Expression mode](https://llamalab.com/automate/doc/expression.html)

## Verify your first check-in

1. Temporarily set **Time await** a few minutes ahead and tap **Start**. Check the flow’s log for `Family Frame check-in HTTP 200`.
2. Ask the frame administrator to refresh the dashboard and check that your town appears.
3. Stop the flow, set **Time await** back to **07:00**, and start it again.

If the log shows **401**, check the personal code and the space after `Bearer`. If it shows **400**, check that geocoding supplies both a locality and a country. If the flow stops after a network error or an Android update, open Automate and start it again. Recheck background location and battery settings if scheduled check-ins keep failing.
