import csv

# Read the numbers from data.csv (assumes all numbers are in a single line, comma-separated)
with open("data.csv", "r") as infile:
    content = infile.read().strip()  # read the whole file and remove any leading/trailing whitespace

# Split the numbers on commas
numbers_list = content.split(',')

# Write to a new CSV file with one number per line
with open("output.csv", "w", newline="") as outfile:
    writer = csv.writer(outfile)
    for number in numbers_list:
        writer.writerow([number])
