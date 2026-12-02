pub fn selected_label(labels: &[String]) -> &str {
    labels.first().unwrap().as_str()
}
