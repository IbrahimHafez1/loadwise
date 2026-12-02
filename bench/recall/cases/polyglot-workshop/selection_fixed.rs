pub fn selected_label(labels: &[String]) -> &str {
    labels.first().map_or("general", String::as_str)
}
