# Sales Report Pipeline (demo workflow)

A small, realistic CSV workflow for VizFlow Studio. It turns a messy order export into two clean reports without writing any code.

**What it does**

1. Reads `data/orders.csv` (25 rows: 2 cancelled orders and 1 duplicated order) and `data/customers.csv` (10 customers, one with no region).
2. Drops cancelled orders, removes duplicate order IDs, and calculates `revenue = qty × unit_price`.
3. Joins orders with customers: orders go to the **Left** input and customers to the **Right** input of *Attach Customer Details*.
4. Fills the missing region with `Unassigned` and stores the order count in a variable.
5. A guard (*Any Valid Orders?*) stops the run with a clear message if cleaning removed everything. Otherwise its **Merge** output continues to two reports at once:
   - `output/revenue_by_region_<date>.csv`
   - `output/top5_customers_<date>.csv`

Expected result: 22 clean orders. West is the top region with 7,547.42 revenue, and Proseware Ltd is the top customer with 3,904.92.

**Features it shows off**: multi-input connectors (Join Left/Right), a flow-level If-Else with a Merge output, fan-out to parallel branches, saved layout, `{{date}}` in file names, and new activities (Add Column, Fill Empty Values, Limit Rows, Fail Workflow).

## Run it

1. Open this repository (or any folder that contains `examples/sales-report`) as your VS Code workspace. File paths in the workflow are relative to the workspace root.
2. Open `examples/sales-report/sales-report.vizflow` with the VizFlow Workflow Builder.
3. Press **Run**. Reports appear in `examples/sales-report/output/`.

## Good demo moments

- Run it and watch the connectors light up as data flows.
- Drag an arrow onto a node body to see it snap to the nearest port, and try making a cycle to see it rejected in red.
- Change *Drop Cancelled* to filter on `Pending` or point the file at an empty CSV to see the guard stop the run.
