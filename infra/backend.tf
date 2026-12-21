# Remote state in the bootstrap bucket, with S3-native locking. The bucket and region are given at
# init: terraform init -backend-config="bucket=<state bucket>" -backend-config="region=<region>"
terraform {
  backend "s3" {
    key          = "engapp/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}
