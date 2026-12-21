provider "aws" {
  region              = var.aws_region
  allowed_account_ids = [var.aws_account_id] # refuses to touch any other account

  default_tags {
    tags = {
      project    = "engapp"
      managed-by = "terraform"
    }
  }
}
