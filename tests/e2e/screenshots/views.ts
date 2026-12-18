import type { ListSchema } from '@ditojs/admin'
import { html } from '@ditojs/utils'
import type { Project } from './models/Project.js'
import { createWidgetView } from '../../utils/views.js'
import planPage from './components/plan-page.js'
import guidePage from './components/guide-page.js'

const statusOptions = ['Planned', 'Active', 'Done']

// The filters of the scopes that list the projects of one status:
const statusFilters = {
  planned: { status: 'Planned' },
  active: { status: 'Active' },
  done: { status: 'Done' }
}

// A showcase of the admin's components, for screenshots of their styling: all
// field types, lists, sections, tabs, panels, trees, buttons and dialogs.
export const projects = createWidgetView<Project>(
  'Project',
  'projects',
  {},
  {
    creatable: true,
    deletable: true,
    columns: {
      name: { label: 'Name', sortable: true },
      status: { label: 'Status' },
      budget: { label: 'Budget' }
    },
    scopes: {
      $default: { label: 'All' },
      planned: { label: 'Planned', filter: statusFilters.planned },
      active: { label: 'Active', filter: statusFilters.active },
      done: { label: 'Done', filter: statusFilters.done }
    },
    filters: {
      search: {
        fields: {
          search: { label: 'Search', type: 'text' }
        }
      }
    },
    paginate: 2,
    form: {
      type: 'form',
      clipboard: true,
      tabs: {
        main: {
          type: 'tab',
          label: 'Main',
          defaultTab: true,
          fields: {
            name: { type: 'text', label: 'Name', required: true },
            budget: { type: 'number', label: 'Budget', width: '1/4' },
            status: {
              type: 'select',
              label: 'Status',
              width: '1/4',
              options: statusOptions
            },
            description: { type: 'textarea', label: 'Description', lines: 3 },
            tags: {
              type: 'multiselect',
              label: 'Tags',
              multiple: true,
              searchable: true,
              options: ['Design', 'Backend', 'Frontend', 'Research']
            },
            priority: {
              type: 'radio',
              label: 'Priority',
              layout: 'horizontal',
              width: '1/2',
              options: ['Low', 'Medium', 'High']
            },
            features: {
              type: 'checkboxes',
              label: 'Features',
              layout: 'horizontal',
              width: '1/2',
              options: ['Search', 'Export', 'Sharing']
            },
            active: { type: 'switch', label: 'Active', width: '1/4' },
            archived: { type: 'checkbox', label: 'Archived', width: '1/4' },
            progress: {
              type: 'slider',
              label: 'Progress',
              width: '1/2',
              range: [0, 100]
            },
            color: { type: 'color', label: 'Color', width: '1/4' },
            startDate: { type: 'date', label: 'Start Date', width: '1/4' },
            openDialog: {
              type: 'button',
              text: 'Open Dialog',
              onClick: ({ showDialog }) => {
                showDialog({
                  fields: {
                    message: {
                      type: 'text',
                      label: 'Message',
                      required: true,
                      clearable: true
                    }
                  },
                  buttons: {
                    cancel: { text: 'Cancel' },
                    submit: { text: 'Send' }
                  }
                })
              }
            }
          }
        },
        details: {
          type: 'tab',
          label: 'Details',
          clipboard: true,
          fields: {
            notes: {
              type: 'markup',
              label: 'Notes',
              marks: {
                bold: true,
                italic: true,
                underline: true,
                strike: true,
                link: true
              },
              nodes: { bulletList: true, orderedList: true }
            },
            config: {
              type: 'code',
              label: 'Config',
              language: 'json',
              resizable: true
            },
            settings: {
              type: 'section',
              label: 'Settings',
              nested: true,
              collapsible: true,
              fields: {
                visibility: {
                  type: 'select',
                  label: 'Visibility',
                  width: '1/2',
                  options: ['Private', 'Public']
                },
                reviewer: { type: 'text', label: 'Reviewer', width: '1/2' }
              }
            },
            advanced: {
              type: 'section',
              label: 'Advanced',
              nested: true,
              collapsible: true,
              collapsed: true,
              fields: {
                slug: { type: 'text', label: 'Slug' },
                // Buttons with infos and no labels, narrow and full-width:
                preview: {
                  type: 'button',
                  text: 'Preview',
                  info: 'Opens the project as visitors see it'
                },
                publish: {
                  type: 'button',
                  text: 'Publish',
                  primary: true,
                  width: 'fill',
                  info: 'Makes the project public'
                }
              }
            },
            // A row of a checkbox and a section without labels, whose fields
            // have labels. Only planned projects show it, so that the other
            // screenshots stay the same:
            approved: {
              type: 'checkbox',
              label: false,
              width: '1/4',
              if: ({ item }) => item.status === 'Planned'
            },
            approval: {
              type: 'section',
              label: false,
              nested: true,
              width: '3/4',
              if: ({ item }) => item.status === 'Planned',
              fields: {
                approver: { type: 'text', label: 'Approver', width: '1/2' },
                approvedOn: { type: 'date', label: 'Approved On', width: '1/2' }
              }
            }
          }
        },
        planning: {
          type: 'tab',
          label: 'Planning',
          clipboard: true,
          fields: {
            contacts: {
              type: 'list',
              label: 'Contacts',
              inlined: true,
              creatable: true,
              deletable: true,
              draggable: true,
              form: {
                type: 'form',
                fields: {
                  name: { type: 'text', label: 'Contact Name', width: '1/2' },
                  email: { type: 'email', label: 'Email', width: '1/2' }
                }
              }
            },
            milestones: {
              type: 'list',
              label: 'Milestones',
              itemLabel: 'title',
              creatable: true,
              editable: true,
              deletable: true,
              columns: {
                title: { label: 'Title' },
                due: { label: 'Due' }
              },
              // A form with a clipboard in the header, compact rows without
              // headers and an inlined object, for their buttons:
              form: {
                type: 'form',
                label: 'Milestone',
                clipboard: true,
                fields: {
                  title: { type: 'text', label: 'Title', required: true },
                  due: { type: 'date', label: 'Due' },
                  steps: {
                    type: 'list',
                    label: 'Steps',
                    inlined: true,
                    creatable: true,
                    deletable: true,
                    draggable: true,
                    form: {
                      type: 'form',
                      compact: true,
                      fields: {
                        text: { type: 'text', label: 'Step' }
                      }
                    }
                  },
                  // Inlined objects with a clipboard, in their label or next
                  // to their edit buttons:
                  review: {
                    type: 'object',
                    label: 'Review',
                    inlined: true,
                    deletable: true,
                    clipboard: true,
                    form: {
                      type: 'form',
                      fields: {
                        reviewer: { type: 'text', label: 'Reviewer' }
                      }
                    }
                  },
                  approval: {
                    type: 'object',
                    label: false,
                    inlined: true,
                    deletable: true,
                    clipboard: true,
                    form: {
                      type: 'form',
                      fields: {
                        approver: { type: 'text', label: 'Approver' }
                      }
                    }
                  },
                  // A collapsible object, which its label toggles and which
                  // its row creates:
                  signoff: {
                    type: 'object',
                    label: 'Sign-off',
                    inlined: true,
                    collapsible: true,
                    creatable: true,
                    deletable: true,
                    clipboard: true,
                    form: {
                      type: 'form',
                      fields: {
                        signer: { type: 'text', label: 'Signer' }
                      }
                    }
                  },
                  // A section with a clipboard below the object, whose
                  // clipboard ends in line with it:
                  handover: {
                    type: 'section',
                    label: 'Handover',
                    nested: true,
                    collapsible: true,
                    clipboard: true,
                    fields: {
                      recipient: { type: 'text', label: 'Recipient' }
                    }
                  }
                }
              }
            },
            phases: {
              type: 'tree-list',
              label: 'Phases',
              itemLabel: 'name',
              collapsed: false,
              editable: true,
              deletable: true,
              draggable: true,
              form: {
                type: 'form',
                fields: { name: { type: 'text', label: 'Phase Name' } }
              },
              children: {
                name: 'tasks',
                itemLabel: 'name',
                editable: true,
                form: {
                  type: 'form',
                  fields: {
                    name: { type: 'text', label: 'Task Name', required: true }
                  }
                }
              }
            }
          }
        },
        extras: {
          type: 'tab',
          label: 'Extras',
          fields: {
            website: {
              type: 'url',
              label: 'Website',
              info: 'The address of the project',
              width: '1/2'
            },
            startTime: {
              type: 'time',
              label: 'Start Time',
              width: '1/4',
              placeholder: 'Starts at'
            },
            meetingAt: {
              type: 'datetime',
              label: 'Meeting',
              width: '1/4',
              clearable: true
            },
            contactInfo: {
              type: 'section',
              label: 'Contact Info',
              nested: true,
              fields: {
                phone: { type: 'text', label: 'Phone', width: '1/2' },
                email: {
                  type: 'email',
                  label: 'Contact Email',
                  width: '1/2',
                  readonly: true
                }
              }
            },
            files: {
              type: 'upload',
              label: 'Files',
              multiple: true,
              draggable: true,
              deletable: true,
              extensions: 'png,pdf',
              clipboard: { interchange: true }
            },
            links: {
              type: 'list',
              label: 'Links',
              inlined: true,
              creatable: true,
              deletable: true,
              draggable: true,
              collapsible: 'all',
              clipboard: { interchange: true },
              // Long suffixes are clipped with an ellipsis:
              itemLabel: ({
                formLabel,
                item
              }: {
                formLabel: string | null
                item: { url?: string; text?: string }
              }) => ({
                text: formLabel ?? '',
                suffix: html` — <small>${item.url ?? item.text}</small>`
              }),
              forms: {
                link: {
                  type: 'form',
                  label: 'Link',
                  // Items with a clipboard, next to their drag and insert
                  // buttons:
                  clipboard: true,
                  fields: {
                    url: { type: 'url', label: 'Link URL' }
                  }
                },
                note: {
                  type: 'form',
                  label: 'Note',
                  fields: {
                    text: { type: 'text', label: 'Note Text' }
                  }
                }
              },
              panels: {
                linksInfo: {
                  type: 'panel',
                  label: 'Links Info',
                  fields: {
                    linksHint: { type: 'label', label: 'Links open in tabs' }
                  }
                }
              }
            },
            // A single upload and a list without labels:
            attachment: {
              type: 'upload',
              label: false,
              clipboard: true
            },
            references: {
              type: 'list',
              label: false,
              inlined: true,
              collapsible: 'all',
              clipboard: true,
              form: {
                type: 'form',
                label: 'Reference',
                clipboard: { interchange: true },
                fields: {
                  url: { type: 'url', label: 'Reference URL' }
                }
              }
            }
          }
        }
      },
      panels: {
        summary: {
          type: 'panel',
          label: 'Summary',
          fields: {
            owner: { type: 'label', label: 'Owner: Ada' }
          }
        }
      }
    }
  }
)

// Further views in a sub-menu, for screenshots of the menus, each listing the
// projects of one scope.
function createScopeView(
  scope: 'planned' | 'done',
  listOptions: Partial<ListSchema<Project>> = {}
) {
  return createWidgetView<Project>(
    'Project',
    'projects',
    {},
    {
      columns: { name: { label: 'Name' } },
      scopes: { [scope]: { defaultScope: true, filter: statusFilters[scope] } },
      ...listOptions
    }
  )
}

export const reports = {
  type: 'menu',
  label: 'Reports',
  items: {
    planned: {
      // A list and scopes wider than narrow windows, with a button below:
      ...createScopeView('planned', {
        creatable: true,
        paginate: 20,
        scopes: {
          $default: { label: 'All Projects' },
          planned: {
            label: 'Planned Projects',
            defaultScope: true,
            filter: statusFilters.planned
          },
          active: { label: 'Active Projects', filter: statusFilters.active },
          done: { label: 'Done Projects', filter: statusFilters.done }
        },
        columns: {
          name: { label: 'Name' },
          status: { label: 'Status' },
          budget: { label: 'Budget' },
          priority: { label: 'Priority' },
          progress: { label: 'Progress' },
          startDate: { label: 'Start Date' },
          website: { label: 'Website' }
        }
      }),
      label: 'Planned Projects'
    },
    done: {
      // A filter without a label, with an info at the edge of the sidebar:
      ...createScopeView('done', {
        filters: {
          search: {
            fields: {
              search: {
                type: 'text',
                label: false,
                info: (
                  'Searches the names and the descriptions of the projects, ' +
                  'and the names of their contacts'
                )
              }
            }
          },
          meetingAt: { filter: 'date-range', label: 'Meeting' }
        }
      }),
      label: 'Done Projects'
    }
  }
} as const

export const account = {
  settings: {
    type: 'form',
    label: 'Account',
    fields: {
      name: { type: 'text', label: 'Name' },
      email: { type: 'email', label: 'Email' },
      password: { type: 'password', label: 'New Password' }
    }
  }
} as const

// Pages of a project. Their required id keeps them out of the menu, which the
// other screenshots show:
export const plan = {
  type: 'page',
  label: 'Plan',
  path: 'project-plans/:id',
  component: planPage
} as const

export const guide = {
  type: 'page',
  label: 'Guide',
  path: 'project-guides/:id',
  component: guidePage
} as const
