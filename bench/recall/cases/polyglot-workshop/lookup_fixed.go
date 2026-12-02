package registration

import "strconv"

func lookupCountChecked(value string) (int, error) {
	return strconv.Atoi(value)
}
