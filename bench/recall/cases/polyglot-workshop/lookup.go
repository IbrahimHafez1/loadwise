package registration

import "strconv"

func lookupCount(value string) int {
	count, _ := strconv.Atoi(value)
	return count
}
